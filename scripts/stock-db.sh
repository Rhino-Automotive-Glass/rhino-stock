#!/usr/bin/env bash
# Stock database module installer (Phase 1B). See docs/platform/standalone-provisioning.md.
#
#   DB_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres \
#   STOCK_PRODUCT_SOURCE=standalone STOCK_APP_URL=http://localhost:3202 \
#   bash scripts/stock-db.sh <command>
#
# Commands
#   plan        print the ordered installation steps (never connects)
#   check       verify the Access prerequisites (read-only)
#   install     install Stock; on an installed database, first verify its
#               history and this checkout's files (stopping before any change
#               if either is inconsistent), then refresh the registration if
#               register.sql changed, set a changed STOCK_APP_URL, and apply
#               pending migrations, each in its own transaction
#   status      print the installation state and an integrity summary (read-only)
#   verify      verify the installation (read-only): the database
#               (checks/verify.sql) and this checkout's files against the
#               recorded checksums. --database-only skips the files;
#               --expect-empty also requires a clean installation without
#               users or business data
#   security    run the security invariants (read-only)
#   catalog     print the Stock catalog fingerprint (read-only)
#   drift       compare the catalog with supabase/module/expected/ (read-only)
#
# The target must be a local database (127.0.0.1 or localhost): Phase 1B never
# installs anywhere else. Never point it at the existing Rhino project; the
# installer also refuses any database that has Stock tables without its ledger.
# Read-only commands run in read-only transactions. Nothing here repairs a
# migration history: see "Recovery" in docs/platform/standalone-provisioning.md.
set -euo pipefail
export LC_ALL=C

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
module="$root/supabase/module"
manifest="$module/module.json"

die() { echo "[stock-db] ERROR: $*" >&2; exit 1; }
say() { echo "[stock-db] $*"; }
field() { node -e "const m=require(process.argv[1]); const v=process.argv[2].split('.').reduce((o,k)=>o?.[k],m); if(v===undefined) process.exit(1); console.log(v)" "$manifest" "$1"; }

cmd="${1:-}"
[ $# -gt 0 ] && shift

version="$(field version)"
cutoff="$(field baseline.cutoff)"
baseline="$module/$(field baseline.file)"
contract="$module/$(field checks.prerequisites)"
register="$module/$(field registration)"
verify="$module/$(field checks.verify)"
security="$module/$(field checks.security)"
catalog="$module/$(field checks.catalog)"

if [ "$cmd" = plan ]; then
  cat <<EOF
Stock module $version (baseline $cutoff). One transaction:
  1. settings     stock.install.product_source, stock.install.app_url
  2. supabase/module/$(field checks.prerequisites)
  3. supabase/module/$(field baseline.file)
  4. supabase/module/products/<STOCK_PRODUCT_SOURCE>.sql
  5. supabase/module/$(field registration)
  6. ledger       private.stock_module_state, private.stock_schema_migrations,
                  and private.platform_migrations (module 'stock') when Access's provisioner made it
  7. supabase/module/$(field checks.verify)
Then, one transaction each: supabase/migrations/* numbered after $cutoff, not yet in the ledger.
EOF
  exit 0
fi

[ -n "${DB_URL:-}" ] || die "set DB_URL to the target database"
case "$DB_URL" in
  postgresql://*@127.0.0.1:*/*|postgresql://*@localhost:*/*) ;;
  *) die "refusing $DB_URL: Phase 1B installs only into a local disposable database (127.0.0.1 or localhost)" ;;
esac

q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
qn() { PGOPTIONS='-c client_min_messages=notice' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
# Read-only: every transaction of this session refuses to write.
qr() { PGOPTIONS='-c client_min_messages=warning -c default_transaction_read_only=on' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
pad() { printf '%020d' "$((10#$1))"; }
rel() { echo "${1#"$root"/}"; }

# none | rhino-managed | broken | installed:<version>:<source>
state() {
  if [ "$(qr -At -c "SELECT to_regclass('private.stock_module_state') IS NOT NULL")" = t ]; then
    qr -At -c "SELECT coalesce((SELECT 'installed:' || version || ':' || product_source
                                FROM private.stock_module_state WHERE module = 'stock'), 'broken')"
  elif [ "$(qr -At -c "SELECT to_regclass('public.stock_pieces') IS NOT NULL OR to_regclass('public.product_stock') IS NOT NULL")" = t ]; then
    echo rhino-managed
  elif [ "$(qr -At -c "SELECT to_regclass('private.stock_schema_migrations') IS NOT NULL")" = t ]; then
    echo broken
  else
    echo none
  fi
}

refuse_unmanaged() {
  case "$1" in
    rhino-managed) die "this database has Stock tables but no module ledger: it looks like the existing Rhino database (managed by hand with supabase/migrations). Never apply the standalone baseline to it." ;;
    broken) die "Stock's ledger tables exist without an installation record; inspect the database before continuing (see Recovery in docs/platform/standalone-provisioning.md)" ;;
  esac
}

# Access's provisioning ledger (private.platform_migrations, created by
# Access's provisioner) is shared by every module of an installation. When it
# exists, Stock records each of its files there too, in the same transaction:
# module 'stock', the version, the file name without its directory, and its
# sha256. Plain INSERTs: a record that is already there is a conflict, never
# something to overwrite. Rows of other modules are never read or changed.
platform() { [ "$(qr -At -c "SELECT to_regclass('private.platform_migrations') IS NOT NULL")" = t ]; }
platform_row() { # platform_row <version> <file>
  echo "INSERT INTO private.platform_migrations (module, version, name, checksum) VALUES ('stock', '$1', '$(basename "$2")', '$(sha "$2")');"
}

# ---------------------------------------------------------------------------
# Verification. Two halves with separate jobs:
#   database  checks/verify.sql, read-only: objects, registration, and both
#             ledgers (required records, kinds, names, checksums' form, and
#             the two ledgers agreeing in both directions). Needs no files.
#   sources   check_sources below, read-only: this checkout's files against
#             the checksums recorded here (immutable baseline, product source
#             and applied migrations), later migration files (names,
#             duplicates, order, shape) and what is pending.
# Problems are collected (one per line) and reported together.
problems="" pending="" refresh_registration=no rows=""
problem() { problems="${problems}$*"$'\n'; }
report_problems() { # report_problems <what is refused>
  [ -z "$problems" ] && return 0
  printf '%s' "$problems" | sed 's/^/[stock-db]   - /' >&2
  die "$1"
}

# Scope 'history' (the installation record and both ledgers) holds at any
# point; 'all' adds the objects and permissions this checkout's release
# expects, so it runs when nothing is pending (checks/verify.sql, Settings).
db_verify() { # db_verify <expect_empty on|off> <scope all|history>; errors go to stderr
  { echo 'BEGIN READ ONLY;'
    echo "SELECT set_config('stock.verify.expect_empty', '$1', true), set_config('stock.verify.scope', '$2', true);"
    cat "$verify"
    echo 'ROLLBACK;'
  } | qr -o /dev/null
}

# Later migration files (numbered after the cut-off) against the applied ones.
# $1: the ledger, one "version|kind|name|sha256" line per record.
check_migration_files() {
  local ledger="$1" f n v kind prev_v="" prev_n="" rec applied_max
  applied_max="$(awk -F'|' '$2 == "migration" { print $1 }' <<<"$ledger" | sort | tail -1)"
  pending=""
  for f in "$root"/supabase/migrations/*.sql; do
    [ -e "$f" ] || continue
    n="$(basename "$f")"
    v="${n%%_*}"
    [[ "$v" =~ ^[0-9]+$ ]] || { problem "migrations: $n has no numeric version"; continue; }
    [[ "$(pad "$v")" > "$(pad "$cutoff")" ]] || continue
    [[ "$n" =~ ^[0-9]{14}_[A-Za-z0-9_-]+\.sql$ ]] \
      || { problem "migration $v: $n must be named <14-digit version>_<name>.sql"; continue; }
    [ "$v" != "$prev_v" ] || problem "migration $v: duplicate migration version ($prev_n and $n); every migration needs its own version"
    prev_v="$v" prev_n="$n"
    rec="$(awk -F'|' -v v="$v" '$1 == v && $2 == "migration" { print $3 "|" $4 }' <<<"$ledger")"
    if [ -n "$rec" ]; then
      [ "${rec%%|*}" = "supabase/migrations/$n" ] \
        || problem "migration $v: recorded as ${rec%%|*}, but the file is supabase/migrations/$n"
      [ "${rec#*|}" = "$(sha "$f")" ] \
        || problem "migration $v: $n changed after it was applied here (ledger $(cut -c1-12 <<<"${rec#*|}"), file $(sha "$f" | cut -c1-12)). Write a new migration instead."
    elif [ -n "$applied_max" ] && [[ "$(pad "$v")" < "$(pad "$applied_max")" ]]; then
      problem "migration $v: not applied here, but the later migration $applied_max is: the history is out of order (a migration was added behind an applied one, or its ledger record is missing)"
    elif [ "$(grep -c '^BEGIN;$' "$f")" != 1 ] || [ "$(grep -c '^COMMIT;$' "$f")" != 1 ]; then
      problem "migration $v: $n must contain BEGIN; and COMMIT; once each, on lines of their own"
    else
      pending="${pending}$f"$'\n'
    fi
  done
  while IFS='|' read -r v kind n _; do
    [ "$kind" = migration ] || continue
    compgen -G "$root/supabase/migrations/${v}_*.sql" >/dev/null \
      || problem "migration $v: the ledger has $n, which is not in supabase/migrations: this checkout is older than the database, or a file was removed"
  done <<<"$ledger"
}

# An immutable file against its ledger record.
immutable() { # immutable <ledger version> <component> <file>
  local recorded file_sha
  recorded="$(awk -F'|' -v v="$1" '$1 == v { print $4 }' <<<"$rows")"
  if [ ! -f "$3" ]; then
    problem "$2: $(rel "$3") is missing from this checkout (installed here with checksum ${recorded:0:12})"
    return 0
  fi
  [ -n "$recorded" ] || return 0 # the database check reports the missing record
  file_sha="$(sha "$3")"
  [ "$recorded" = "$file_sha" ] \
    || problem "$2: $(rel "$3") differs from the file installed here (installed ${recorded:0:12}, checkout ${file_sha:0:12}). Installed $2 files never change: restore the released file, or rebuild a disposable database."
}

# This checkout's files against an installed database.
check_sources() {
  local installed_version installed_baseline installed_source installed_contract product_rel recorded
  IFS='|' read -r installed_version installed_baseline installed_source installed_contract \
    < <(qr -At -F'|' -c "SELECT version, baseline, product_source, coalesce(access_contract ->> 'contract', '') FROM private.stock_module_state WHERE module = 'stock'") || true
  rows="$(qr -At -F'|' -c "SELECT version, kind, name, sha256 FROM private.stock_schema_migrations ORDER BY version" 2>/dev/null)" \
    || { problem "ledger: private.stock_schema_migrations cannot be read"; rows=""; }
  [ "$installed_version" = "$version" ] \
    || problem "module version: this database has Stock $installed_version, this checkout is Stock $version (installations are not moved between module versions)"
  [ "$installed_baseline" = "$cutoff" ] \
    || problem "baseline: this database was installed from baseline $installed_baseline, this checkout's is $cutoff (re-baselining an installation is not supported)"
  [ "$installed_contract" = "$(field requires.modules.access.contract)" ] \
    || problem "Access contract: recorded '$installed_contract', this checkout requires '$(field requires.modules.access.contract)'"
  immutable "$cutoff" baseline "$baseline"
  if product_rel="$(field "productSources.$installed_source" 2>/dev/null)"; then
    immutable product-source product-source "$module/$product_rel"
  else
    problem "product-source: this checkout has no product source '$installed_source'"
  fi
  recorded="$(awk -F'|' '$1 == "registration" { print $4 }' <<<"$rows")"
  refresh_registration=no
  if [ ! -f "$register" ]; then
    problem "registration: $(rel "$register") is missing from this checkout"
  elif [ -n "$recorded" ] && [ "$recorded" != "$(sha "$register")" ]; then
    refresh_registration=yes
  fi
  check_migration_files "$rows"
}

# 'all' when nothing is pending, else 'history'.
scope() { if [ -z "$pending" ] && [ "$refresh_registration" = no ]; then echo all; else echo history; fi; }

say_pending() {
  local count
  count="$(printf '%s' "$pending" | grep -c . || true)"
  if [ "$count" -gt 0 ]; then
    say "$count pending migration(s): $(printf '%s' "$pending" | xargs -n1 basename | tr '\n' ' ')(install applies them)"
  fi
  [ "$refresh_registration" = no ] || say "registration refresh pending: $(rel "$register") changed since it was installed here (install applies it)"
  return 0
}

# ---------------------------------------------------------------------------
apply_pending() {
  local file name v applied=0 has_platform=no
  ! platform || has_platform=yes
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    name="$(basename "$file")"
    v="${name%%_*}"
    say "applying $name"
    {
      echo 'BEGIN;'
      sed '/^BEGIN;$/d; /^COMMIT;$/d' "$file"
      echo "INSERT INTO private.stock_schema_migrations (version, kind, name, sha256) VALUES (:'v', 'migration', :'name', :'sha');"
      [ "$has_platform" = no ] || platform_row "$v" "$file"
      echo "UPDATE private.stock_module_state SET updated_at = now();"
      echo 'COMMIT;'
    } | q -v v="$v" -v name="supabase/migrations/$name" -v sha="$(sha "$file")" \
      || die "migration $v ($name) failed and was rolled back with its ledger records; migrations before it stay applied. Fix it and run install again."
    applied=$((applied + 1))
  done <<<"$pending"
  say "$applied pending migration(s) applied"
}

# Re-run the create-only registration. With "refresh", also record the new
# register.sql checksum in both ledgers, only where they still hold the
# previous one; all in one transaction, verified before it commits.
registration() { # registration <url> <verify scope> [refresh <previous sha>]
  local has_platform=off
  ! platform || has_platform=on
  {
    echo "\\o /dev/null"
    echo "SELECT set_config('stock.install.app_url', :'url', true), set_config('stock.verify.scope', :'scope', true),"
    echo "       set_config('stock.install.registration_was', :'was', true),"
    echo "       set_config('stock.install.registration_sha', :'now', true),"
    echo "       set_config('stock.install.platform', :'plat', true);"
    echo "\\o"
    cat "$contract" "$register"
    if [ "${3:-}" = refresh ]; then
      cat <<'SQL'
DO $$
BEGIN
  UPDATE private.stock_schema_migrations
     SET sha256 = current_setting('stock.install.registration_sha'), applied_at = now()
   WHERE version = 'registration' AND kind = 'registration' AND name = 'supabase/module/register.sql'
     AND sha256 = current_setting('stock.install.registration_was');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'registration: the private ledger record changed during the refresh; nothing was changed';
  END IF;
  IF current_setting('stock.install.platform') = 'on' THEN
    UPDATE private.platform_migrations
       SET checksum = current_setting('stock.install.registration_sha'), applied_at = now()
     WHERE module = 'stock' AND version = 'registration' AND name = 'register.sql'
       AND checksum = current_setting('stock.install.registration_was');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'registration: the shared ledger record changed during the refresh; nothing was changed';
    END IF;
  END IF;
  UPDATE private.stock_module_state SET updated_at = now() WHERE module = 'stock';
END;
$$;
SQL
    fi
    cat "$verify"
  } | qn -1 -v url="$1" -v scope="$2" -v was="${4:-}" -v now="$(sha "$register")" -v plat="$has_platform"
}

case "$cmd" in
  check)
    { echo 'BEGIN READ ONLY;'; cat "$contract"; echo 'ROLLBACK;'; } | qr
    say "Access prerequisites satisfied"
    ;;

  status)
    s="$(state)"
    echo "state: $s"
    case "$s" in
      installed:*)
        qr -c "SELECT module, version, baseline, product_source, installed_at, updated_at FROM private.stock_module_state"
        qr -c "SELECT version, kind, name, left(sha256, 12) AS sha256, applied_at FROM private.stock_schema_migrations ORDER BY applied_at, version"
        qr -c "SELECT key, url, is_active FROM public.connected_apps WHERE key = 'stock'"
        qr -At -c "SELECT 'stock permissions registered: ' || count(*) FROM public.permissions WHERE app = 'stock'"
        if platform; then
          qr -c "SELECT module, version, name, left(checksum, 12) AS checksum, applied_at FROM private.platform_migrations ORDER BY applied_at, module, version"
        fi
        check_sources
        if db_verify off "$(scope)" 2>/dev/null; then echo "database check ($(scope)): ok"; else echo "database check ($(scope)): FAILED (run verify for details)"; fi
        if [ -z "$problems" ]; then echo "source files: ok"; else echo "source files: $(printf '%s' "$problems" | grep -c .) problem(s) (run verify for details)"; fi
        say_pending
        ;;
    esac
    ;;

  install)
    source_="${STOCK_PRODUCT_SOURCE:-}"
    [[ "$source_" =~ ^(standalone|rhino)$ ]] || die "set STOCK_PRODUCT_SOURCE to standalone or rhino (there is no default)"
    url="${STOCK_APP_URL:-}"
    [ -z "$url" ] || [[ "$url" =~ ^https?://[^[:space:]/?#]+ ]] || die "STOCK_APP_URL must be an absolute http(s) URL"
    product="$module/$(field "productSources.$source_")"
    [ -f "$product" ] || die "product-source: $(rel "$product") is missing from this checkout. Nothing was changed."
    s="$(state)"
    refuse_unmanaged "$s"

    if [ "$s" = none ]; then
      # Nothing of Stock may exist yet, and every later migration must be
      # applicable, before the first change.
      if platform; then
        n="$(qr -At -c "SELECT count(*) FROM private.platform_migrations WHERE module = 'stock'")"
        [ "$n" = 0 ] || die "private.platform_migrations already has $n Stock record(s), but Stock is not installed here: the history is inconsistent. Nothing was changed (see Recovery in docs/platform/standalone-provisioning.md)."
      fi
      check_migration_files ""
      report_problems "this checkout's migration files cannot be installed. Nothing was changed."
      say "installing Stock $version (baseline $cutoff, product source $source_)"
      {
        echo "\\o /dev/null"
        echo "SELECT set_config('stock.install.product_source', :'src', true), set_config('stock.install.app_url', :'url', true),"
        echo "       set_config('stock.verify.scope', :'scope', true);"
        echo "\\o"
        cat "$contract" "$baseline" "$product" "$register"
        cat <<'SQL'
INSERT INTO private.stock_module_state (module, version, baseline, product_source, access_contract)
VALUES ('stock', :'version', :'cutoff', :'src', current_setting('stock.install.access_contract')::jsonb);
INSERT INTO private.stock_schema_migrations (version, kind, name, sha256) VALUES
  (:'cutoff', 'baseline', 'supabase/module/baseline/stock.sql', :'baseline_sha'),
  ('product-source', 'product_source', :'product_name', :'product_sha'),
  ('registration', 'registration', 'supabase/module/register.sql', :'register_sha');
SQL
        if platform; then
          platform_row "$cutoff" "$baseline"
          platform_row product-source "$product"
          platform_row registration "$register"
        fi
        cat "$verify"
        echo "NOTIFY pgrst, 'reload schema';"
      } | qn -1 -v src="$source_" -v url="$url" -v version="$version" -v cutoff="$cutoff" \
            -v baseline_sha="$(sha "$baseline")" -v product_name="supabase/module/products/$source_.sql" \
            -v product_sha="$(sha "$product")" -v register_sha="$(sha "$register")" -v scope="$(scope)"
      say "installed"
    else
      recorded="${s##*:}"
      [ "$recorded" = "$source_" ] || die "product source: installed with product source '$recorded'; refusing '$source_' (switching sources is not supported). Nothing was changed."
      # Before any change: the database's history and objects, then this
      # checkout's files against what was installed.
      db_verify off history || die "the installation's history is inconsistent (above). Nothing was changed (see Recovery in docs/platform/standalone-provisioning.md)."
      check_sources
      report_problems "this checkout does not match what is installed here. Nothing was changed (see Recovery in docs/platform/standalone-provisioning.md)."
      say "already installed ($s): history and files verified"
      current_url="$(qr -At -c "SELECT coalesce(url, '') FROM public.connected_apps WHERE key = 'stock'")"
      wanted_url="$(echo "$url" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
      if [ "$refresh_registration" = yes ]; then
        say "registration: $(rel "$register") changed; refreshing it (create-only) and recording its new checksum"
        refresh_registration=no # the verify inside the refresh sees it applied
        registration "$url" "$(scope)" refresh "$(qr -At -c "SELECT sha256 FROM private.stock_schema_migrations WHERE version = 'registration'")"
      elif [ -n "$wanted_url" ] && [ "$wanted_url" != "$current_url" ]; then
        say "registration: setting the application URL"
        registration "$url" "$(scope)"
      else
        say "registration up to date"
      fi
    fi
    apply_pending
    q -c "NOTIFY pgrst, 'reload schema'"
    db_verify off all || die "the final verification failed (above)"
    problems=""
    check_sources
    report_problems "the final verification of the files failed"
    ;;

  verify)
    expect=off files=yes
    for a in "$@"; do
      case "$a" in
        --expect-empty) expect=on ;;
        --database-only) files=no ;;
        *) die "unknown option $a (verify [--expect-empty] [--database-only])" ;;
      esac
    done
    ok=yes
    if [ "$files" = yes ]; then
      s="$(state)"
      case "$s" in installed:*) check_sources ;; esac
    fi
    db_verify "$expect" "$(scope)" || ok=no
    if [ -n "$problems" ]; then
      printf '%s' "$problems" | sed 's/^/[stock-db]   - /' >&2
      ok=no
    fi
    [ "$ok" = yes ] || die "verification failed (nothing was changed)"
    say "verified: database ($(scope))$([ "$files" = yes ] && echo ' and source files')$([ $expect = on ] && echo ' (clean installation: no users or business data)')"
    [ "$(scope)" = all ] || say "objects and permissions of this release are verified once install applies what is pending"
    [ "$files" = no ] || say_pending
    ;;

  security)
    { echo 'BEGIN READ ONLY;'; cat "$security"; echo 'ROLLBACK;'; } \
      | PGOPTIONS='-c client_min_messages=notice -c default_transaction_read_only=on' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1
    ;;

  catalog)
    qr -At -v scope="${1:-stock}" -f "$catalog"
    ;;

  drift)
    s="$(state)"
    case "$s" in installed:*) ;; *) die "not a module installation ($s)" ;; esac
    expected="$module/$(field "checks.expectedCatalog.${s##*:}")"
    [ -f "$expected" ] || die "missing $expected"
    if diff -u "$expected" <(qr -At -v scope=stock -f "$catalog"); then
      say "no schema drift"
    else
      die "schema drift: the live Stock catalog differs from $(basename "$expected") (lines - expected, + live)"
    fi
    ;;

  *)
    sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d; s/^# \{0,1\}//'
    [ -z "$cmd" ] || exit 2
    ;;
esac

#!/usr/bin/env bash
# Stock database module installer (Phase 1B). See docs/platform/standalone-provisioning.md.
#
#   DB_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres \
#   STOCK_PRODUCT_SOURCE=standalone STOCK_APP_URL=http://localhost:3202 \
#   bash scripts/stock-db.sh <command>
#
# Commands
#   plan        print the ordered installation steps (never connects)
#   check       verify the Access prerequisites (read-only, rolled back)
#   install     install Stock, or on an installed database re-check, re-run the
#               create-only registration and apply pending migrations
#   status      print the installation state (read-only)
#   verify      verify the installation (read-only); --expect-empty also
#               requires a clean installation without users or business data
#   security    run the security invariants (read-only)
#   catalog     print the Stock catalog fingerprint (read-only)
#   drift       compare the catalog with supabase/module/expected/ (read-only)
#
# The target must be a local database (127.0.0.1 or localhost): Phase 1B never
# installs anywhere else. Never point it at the existing Rhino project; the
# installer also refuses any database that has Stock tables without its ledger.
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
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
pad() { printf '%020d' "$((10#$1))"; }

# none | rhino-managed | broken | installed:<version>:<source>
state() {
  if [ "$(q -At -c "SELECT to_regclass('private.stock_module_state') IS NOT NULL")" = t ]; then
    q -At -c "SELECT coalesce((SELECT 'installed:' || version || ':' || product_source
                               FROM private.stock_module_state WHERE module = 'stock'), 'broken')"
  elif [ "$(q -At -c "SELECT to_regclass('public.stock_pieces') IS NOT NULL OR to_regclass('public.product_stock') IS NOT NULL")" = t ]; then
    echo rhino-managed
  else
    echo none
  fi
}

refuse_unmanaged() {
  case "$1" in
    rhino-managed) die "this database has Stock tables but no module ledger: it looks like the existing Rhino database (managed by hand with supabase/migrations). Never apply the standalone baseline to it." ;;
    broken) die "private.stock_module_state exists without an installation row; inspect the database before continuing" ;;
  esac
}

# Access's provisioning ledger (private.platform_migrations, created by
# Access's provisioner) is shared by every module of an installation. When it
# exists, Stock records its files there too, in the same transaction: module
# 'stock', the version, the file name and its sha256.
platform() { [ "$(q -At -c "SELECT to_regclass('private.platform_migrations') IS NOT NULL")" = t ]; }
platform_row() { # platform_row <version> <file> [update]
  local conflict=''
  [ "${3:-}" = update ] && conflict='ON CONFLICT (module, version) DO UPDATE SET name = EXCLUDED.name, checksum = EXCLUDED.checksum, applied_at = now()'
  echo "INSERT INTO private.platform_migrations (module, version, name, checksum) VALUES ('stock', '$1', '$(basename "$2")', '$(sha "$2")') $conflict;"
}

# Applies migrations numbered after the baseline cut-off that the ledger lacks.
apply_pending() {
  local file name v recorded applied=0
  for v in $(q -At -c "SELECT version FROM private.stock_schema_migrations WHERE kind = 'migration' ORDER BY version"); do
    compgen -G "$root/supabase/migrations/${v}_*.sql" >/dev/null \
      || die "the ledger has migration $v, which is not in supabase/migrations: this checkout is older than the database, or a file was removed"
  done
  for file in "$root"/supabase/migrations/*.sql; do
    name="$(basename "$file")"
    v="${name%%_*}"
    [[ "$v" =~ ^[0-9]+$ ]] || die "unnumbered migration $name"
    [[ "$(pad "$v")" > "$(pad "$cutoff")" ]] || continue
    recorded="$(q -At -c "SELECT sha256 FROM private.stock_schema_migrations WHERE version = '$v'")"
    if [ -n "$recorded" ]; then
      [ "$recorded" = "$(sha "$file")" ] \
        || die "$name changed after it was applied here (ledger ${recorded:0:12}, file $(sha "$file" | cut -c1-12)). Write a new migration instead."
      continue
    fi
    [ "$(grep -c '^BEGIN;$' "$file")" = 1 ] && [ "$(grep -c '^COMMIT;$' "$file")" = 1 ] \
      || die "$name must contain BEGIN; and COMMIT; once each, on lines of their own"
    say "applying $name"
    {
      echo 'BEGIN;'
      sed '/^BEGIN;$/d; /^COMMIT;$/d' "$file"
      echo "INSERT INTO private.stock_schema_migrations (version, kind, name, sha256) VALUES (:'v', 'migration', :'name', :'sha');"
      ! platform || platform_row "$v" "$file"
      echo "UPDATE private.stock_module_state SET updated_at = now();"
      echo 'COMMIT;'
    } | q -v v="$v" -v name="supabase/migrations/$name" -v sha="$(sha "$file")"
    applied=$((applied + 1))
  done
  say "$applied pending migration(s) applied"
}

case "$cmd" in
  check)
    { echo 'BEGIN;'; cat "$contract"; echo 'ROLLBACK;'; } | q
    say "Access prerequisites satisfied"
    ;;

  status)
    s="$(state)"
    echo "state: $s"
    case "$s" in
      installed:*)
        q -c "SELECT module, version, baseline, product_source, installed_at, updated_at FROM private.stock_module_state"
        q -c "SELECT version, kind, name, left(sha256, 12) AS sha256, applied_at FROM private.stock_schema_migrations ORDER BY applied_at, version"
        q -c "SELECT key, url, is_active FROM public.connected_apps WHERE key = 'stock'"
        q -At -c "SELECT 'stock permissions registered: ' || count(*) FROM public.permissions WHERE app = 'stock'"
        if platform; then
          q -c "SELECT module, version, name, left(checksum, 12) AS checksum, applied_at FROM private.platform_migrations ORDER BY applied_at, module, version"
        fi
        ;;
    esac
    ;;

  install)
    source_="${STOCK_PRODUCT_SOURCE:-}"
    [[ "$source_" =~ ^(standalone|rhino)$ ]] || die "set STOCK_PRODUCT_SOURCE to standalone or rhino (there is no default)"
    url="${STOCK_APP_URL:-}"
    [ -z "$url" ] || [[ "$url" =~ ^https?://[^[:space:]/?#]+ ]] || die "STOCK_APP_URL must be an absolute http(s) URL"
    product="$module/$(field "productSources.$source_")"
    s="$(state)"
    refuse_unmanaged "$s"

    if [ "$s" = none ]; then
      say "installing Stock $version (baseline $cutoff, product source $source_)"
      {
        echo "\\o /dev/null"
        echo "SELECT set_config('stock.install.product_source', :'src', true), set_config('stock.install.app_url', :'url', true);"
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
          platform_row registration "$register" update
        fi
        cat "$verify"
        echo "NOTIFY pgrst, 'reload schema';"
      } | qn -1 -v src="$source_" -v url="$url" -v version="$version" -v cutoff="$cutoff" \
            -v baseline_sha="$(sha "$baseline")" -v product_name="supabase/module/products/$source_.sql" \
            -v product_sha="$(sha "$product")" -v register_sha="$(sha "$register")"
      say "installed"
    else
      recorded="${s##*:}"
      [ "$recorded" = "$source_" ] || die "installed with product source '$recorded'; refusing '$source_' (switching sources is not supported)"
      [ "$(q -At -c "SELECT sha256 FROM private.stock_schema_migrations WHERE kind = 'baseline'")" = "$(sha "$baseline")" ] \
        || die "supabase/module/baseline/stock.sql differs from the one installed here; baselines never change after release (rebuild a disposable database instead)"
      say "already installed ($s): checking Access, re-running the create-only registration"
      {
        echo "\\o /dev/null"
        echo "SELECT set_config('stock.install.app_url', :'url', true);"
        echo "\\o"
        cat "$contract" "$register"
        cat <<'SQL'
UPDATE private.stock_schema_migrations SET sha256 = :'register_sha', applied_at = now() WHERE version = 'registration';
UPDATE private.stock_module_state SET updated_at = now();
SQL
        ! platform || platform_row registration "$register" update
        cat "$verify"
      } | qn -1 -v url="$url" -v register_sha="$(sha "$register")"
    fi
    apply_pending
    q -c "NOTIFY pgrst, 'reload schema'"
    ;;

  verify)
    expect=off
    [ "${1:-}" = --expect-empty ] && expect=on
    { echo 'BEGIN;'; echo "SELECT set_config('stock.verify.expect_empty', '$expect', true);"; cat "$verify"; echo 'ROLLBACK;'; } | q -o /dev/null
    say "verified$([ $expect = on ] && echo ' (clean installation: no users or business data)')"
    ;;

  security)
    { echo 'BEGIN;'; cat "$security"; echo 'ROLLBACK;'; } | qn
    ;;

  catalog)
    q -At -v scope="${1:-stock}" -f "$catalog"
    ;;

  drift)
    s="$(state)"
    case "$s" in installed:*) ;; *) die "not a module installation ($s)" ;; esac
    expected="$module/$(field "checks.expectedCatalog.${s##*:}")"
    [ -f "$expected" ] || die "missing $expected"
    if diff -u "$expected" <(q -At -v scope=stock -f "$catalog"); then
      say "no schema drift"
    else
      die "schema drift: the live Stock catalog differs from $(basename "$expected") (lines - expected, + live)"
    fi
    ;;

  *)
    sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    [ -z "$cmd" ] || exit 2
    ;;
esac

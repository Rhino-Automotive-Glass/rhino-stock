#!/usr/bin/env bash
# Phase 1B disposable environments: two independent local Supabase projects.
#
#   bash tests/standalone/env.sh <command> [customer-a|customer-b]   (default customer-b)
#
#   customer-a  Access + Stock, Rhino-compatible product source over a SYNTHETIC
#               public.product_codes (tests/standalone/fixtures/rhino-product-codes.sql)
#               API :59611  DB :59612  Stock app :3201  Access app :3301
#   customer-b  Access + Stock, standalone product source, no Rhino Code
#               API :59621  DB :59622  Stock app :3202  Access app :3302
#
# Commands
#   start       start the local Supabase (own project id, ports, JWT signing key)
#   stop        stop it (its containers only; data kept in its Docker volume)
#   urls        print its API, database and keys (local values only)
#   reset       DESTRUCTIVE: wipe the database back to an empty Supabase project
#   provision   install Access (from $ACCESS_REPO, default ../rhino-access) unless
#               present, check it, then Stock (scripts/stock-db.sh install) and
#               the ledger both share. Re-runnable.
#   seed        load the optional test fixture (users, products, racks, a count)
#   rebuild     reset + provision + verify that the result is a clean installation
#   prereq      DESTRUCTIVE: prove Stock refuses a database without Access, and
#               one with Access but without the registry migration; ends provisioned
#   test-db     DESTRUCTIVE: rebuild, load the fixture, run every database suite
#   load        DESTRUCTIVE: rebuild and load the fixture (what API/e2e start from)
#   test-api    load, then the API suite (tests/api) against this environment
#   test-e2e    load, then the browser suite (tests/e2e) against this environment
#   security    run the security invariants
#   serve       run the app against this environment, on its own port (3201 or 3202)
#   target      write tests/standalone/.state/<customer>.target.json, the
#               pre-provisioned target file for STOCK_TEST_TARGET (read-only
#               suites; never loaded or reset by them). Load the environment first.
#
# Ownership: `start` and every reset mark the database as this environment's
# (COMMENT ON DATABASE 'rhino-stock disposable <project> <token>'), with the
# token in tests/standalone/.state/<customer>.owner.json (mode 600, git-ignored).
# tests/app/target.ts checks both before a target is used.
#
# The shared ledger (private.platform_migrations) is Access's: its definition
# is the file that Access's supabase/module.json publishes as
# provisioningLedger, read and checked by access-contract.mjs before anything
# is reset or installed. When it cannot be found, read, trusted or created,
# these commands stop. They never carry on without it.
#   ACCESS_LEDGER=on    (default) Access with the shared ledger
#   ACCESS_LEDGER=off   on purpose, Access without it: its plan as one stream
#                       (emit-install.sh). Stock then keeps only its own ledger.
#                       The only way to a ledger-free installation here.
#
# Test hook:
#   STOCK_INSTALLER=<path>/scripts/stock-db.sh   install with that copy of the installer
#
# Every command checks that the database it touches is this environment's own
# (127.0.0.1 and the port in its config.toml). Nothing here can reach a remote
# project: there is no --remote anywhere in this file.
set -euo pipefail
export LC_ALL=C

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

die() { echo "[env] ERROR: $*" >&2; exit 1; }
say() { echo "[env:$customer] $*"; }

cmd="${1:-}"
customer="${2:-customer-b}"
case "$customer" in
  customer-a) source_=rhino; app_port=3201; access_port=3301 ;;
  customer-b) source_=standalone; app_port=3202; access_port=3302 ;;
  *) die "unknown environment '$customer' (customer-a or customer-b)" ;;
esac
dir="tests/standalone/$customer"
config="$dir/supabase/config.toml"
ACCESS_REPO="${ACCESS_REPO:-$root/../rhino-access}"
SERVICES_OFF="studio,imgproxy,mailpit,logflare,vector,supavisor,edge-runtime,postgres-meta,realtime,storage-api"
state_dir="tests/standalone/.state"
installer="${STOCK_INSTALLER:-scripts/stock-db.sh}"
[[ "$(basename "$installer")" == stock-db.sh && -f "$installer" ]] || die "STOCK_INSTALLER must name a copy of scripts/stock-db.sh"
ledger_mode="${ACCESS_LEDGER:-on}"
case "$ledger_mode" in on|off) ;; *) die "ACCESS_LEDGER is '$ledger_mode': use on (default) or off (deliberately without the shared ledger)" ;; esac

section_port() { awk -v s="[$1]" '$0==s{f=1;next} /^\[/{f=0} f && $1=="port"{print $3; exit}' "$config"; }
db_port="$(section_port db)"
api_port="$(section_port api)"
project_id="$(sed -n 's/^project_id = "\(.*\)"$/\1/p' "$config")"
[[ "$db_port" =~ ^[0-9]+$ && "$api_port" =~ ^[0-9]+$ && "$project_id" == rhino-stock-1b-* ]] || die "bad $config"

status_env() { supabase status --workdir "$dir" -o env 2>/dev/null; }

# The database URL, only if it is this environment's own local database.
db_url() {
  local env url
  env="$(status_env)" || die "$customer is not running: bash tests/standalone/env.sh start $customer"
  url="$(sed -n 's/^DB_URL="\(.*\)"$/\1/p' <<<"$env")"
  [ "$url" = "postgresql://postgres:postgres@127.0.0.1:$db_port/postgres" ] \
    || die "refusing '$url': expected this environment's local database on port $db_port"
  echo "$url"
}
q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB" -X -q -v ON_ERROR_STOP=1 "$@"; }

# Access as it publishes itself, read and checked before the first change:
# the shared ledger's SQL and the install plan, copied to $access so that what
# runs is what was checked. Nothing to look up with ACCESS_LEDGER=off.
access=""
discover_access() {
  [ -f "$ACCESS_REPO/scripts/db/install-plan.sh" ] && [ -f "$ACCESS_REPO/scripts/db/emit-install.sh" ] \
    || die "Access installer not found in $ACCESS_REPO (set ACCESS_REPO)"
  [ "$ledger_mode" = on ] || return 0
  access="$(mktemp -d "${TMPDIR:-/tmp}/stock-access.XXXXXX")"
  trap 'rm -rf "$access"' EXIT
  node tests/standalone/access-contract.mjs "$ACCESS_REPO" "$access" \
    || die "Access's published provisioning contract in $ACCESS_REPO cannot be used (above). Nothing was changed. This does not select an installation without the shared ledger; only ACCESS_LEDGER=off does."
}

# What was installed from where (git-ignored, for reports).
record_access() {
  mkdir -p "$state_dir"
  {
    echo "access_repo=$(cd "$ACCESS_REPO" && pwd)"
    echo "access_commit=$(git -C "$ACCESS_REPO" rev-parse HEAD 2>/dev/null || echo none)"
    echo "access_uncommitted_files=$(git -C "$ACCESS_REPO" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
    echo "access_install_sql_sha256=$(bash "$ACCESS_REPO/scripts/db/emit-install.sh" | shasum -a 256 | cut -d' ' -f1)"
    echo "access_ledger=$ledger_mode"
    if [ "$ledger_mode" = on ]; then
      cat "$access/contract"
      awk -F'|' '{ print "access_file=" $1 " " substr($3, 1, 16) " " $4 }' "$access/plan"
    fi
  } > "$state_dir/$customer.access"
}

install_access() {
  record_access
  say "installing Access from $ACCESS_REPO ($(sed -n 's/^access_commit=//p' "$state_dir/$customer.access" | cut -c1-7), $(sed -n 's/^access_uncommitted_files=//p' "$state_dir/$customer.access") uncommitted file(s))"
  if [ "$ledger_mode" = off ]; then
    say "ACCESS_LEDGER=off: installing Access without the shared ledger, on purpose (emit-install.sh)"
    bash "$ACCESS_REPO/scripts/db/emit-install.sh" | q -o /dev/null || die "Access could not be installed. Stock was not installed."
    return
  fi
  # As Access's own provisioner does (docs/platform/phase-1c-handoff.md in
  # rhino-access): only into an empty database; the shared ledger; then each
  # file of its plan in its own transaction with its ledger row inside.
  local tables
  tables="$(has_ledger || q -At -c "SELECT string_agg(schemaname || '.' || tablename, ', ') FROM pg_tables WHERE schemaname IN ('public', 'private')")"
  [ -z "$tables" ] || die "this database has tables ($tables) but neither Access nor the shared ledger: it is not an empty project. Access and Stock were not installed."
  say "creating the shared ledger from Access's $(sed -n 's/^ledger_file=//p' "$access/contract") (contract version $(sed -n 's/^ledger_contract_version=//p' "$access/contract"), sha256 $(sed -n 's/^ledger_sha256=//p' "$access/contract" | cut -c1-12))"
  { cat "$access/ledger.sql"; echo; cat <<'SQL'
-- Is it the ledger that the contract names, with what every module writes?
DO $$
BEGIN
  IF to_regclass('private.platform_migrations') IS NULL THEN
    RAISE EXCEPTION 'the published ledger SQL left no private.platform_migrations';
  END IF;
  PERFORM module, version, name, checksum, applied_at FROM private.platform_migrations LIMIT 0;
  IF NOT EXISTS (
    SELECT FROM pg_index i
     WHERE i.indrelid = to_regclass('private.platform_migrations') AND i.indisprimary
       AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a
             WHERE a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)) = ARRAY['module', 'version']) THEN
    RAISE EXCEPTION 'private.platform_migrations is not keyed by module and version';
  END IF;
END;
$$;
SQL
  } | q -1 -o /dev/null -f - || die "Access's shared ledger could not be initialized (above); it was rolled back. Access and Stock were not installed."
  local version name checksum _path
  while IFS='|' read -r version name checksum _path; do
    awk -v row="INSERT INTO private.platform_migrations (module, version, name, checksum) VALUES ('access', '$version', '$name', '$checksum');" \
      '$0 == "COMMIT;" { print row } { print }' "$access/steps/$name" | q -o /dev/null \
      || die "Access step $version ($name) failed and was rolled back with its ledger record. Stock was not installed."
  done < "$access/plan"
  q -o /dev/null -c "SELECT private.access_set_app_url('access', 'http://localhost:$access_port')"
}

has_ledger() { [ "$(q -At -c "SELECT to_regclass('private.platform_migrations') IS NOT NULL")" = t ]; }

# Before Stock: Access is complete, and its history is the install plan's,
# step by step (version, file name, checksum), no more and no less.
verify_access() {
  if [ "$ledger_mode" = off ]; then
    ! has_ledger || die "ACCESS_LEDGER=off, but this database has the shared ledger: run without it (or rebuild). Stock was not installed."
  else
    has_ledger || die "this Access installation has no shared ledger (private.platform_migrations). Stock was not installed. Rebuild it; if it has none on purpose, say so with ACCESS_LEDGER=off."
    local difference
    difference="$(diff <(cut -d'|' -f1-3 "$access/plan") \
      <(q -At -F'|' -c "SELECT version, name, checksum FROM private.platform_migrations WHERE module = 'access' ORDER BY version") \
      | sed -n 's/^< /  expected from the plan: /p; s/^> /  recorded here:          /p')" || true
    [ -z "$difference" ] || { echo "$difference" >&2; die "Access's records in the shared ledger are not its install plan (above). Stock was not installed."; }
  fi
  DB_URL="$DB" bash "$installer" check >/dev/null || die "Access is incomplete (above). Stock was not installed."
  if [ "$ledger_mode" = off ]; then say "Access verified (no shared ledger, on purpose)"
  else say "Access verified: $(grep -c . "$access/plan") step(s) in the shared ledger, as in its install plan"; fi
}

other_records() { q -At -c "SELECT row_to_json(p) FROM private.platform_migrations p WHERE module <> 'stock' ORDER BY module, version"; }

# After Stock: the same records of every other module, both ledgers agreeing
# on Stock's, and the product source and registration being the installed files.
verify_shared_ledger() { # verify_shared_ledger <other_records before Stock>
  if [ "$ledger_mode" = off ]; then
    ! has_ledger || die "a shared ledger appeared in an installation without one"
    return 0
  fi
  [ "$(other_records)" = "$1" ] || die "installing Stock changed another module's records in the shared ledger"
  local conflicts files recorded
  conflicts="$(q -At -c "SELECT string_agg(coalesce(s.version, p.version), ', ')
    FROM private.stock_schema_migrations s
    FULL JOIN (SELECT * FROM private.platform_migrations WHERE module = 'stock') p ON p.version = s.version
    WHERE s.version IS NULL OR p.version IS NULL OR p.checksum <> s.sha256 OR p.name <> regexp_replace(s.name, '^.*/', '')")"
  [ -z "$conflicts" ] || die "Stock's own ledger and the shared ledger disagree on: $conflicts"
  files="$(for f in "products/$source_.sql" register.sql; do
    echo "supabase/module/$f|$(shasum -a 256 "$(dirname "$installer")/../supabase/module/$f" | cut -d' ' -f1)"; done)"
  recorded="$(q -At -F'|' -c "SELECT name, sha256 FROM private.stock_schema_migrations WHERE version IN ('product-source', 'registration') ORDER BY version")"
  [ "$recorded" = "$files" ] || die "the recorded product source and registration are not the installed files (recorded: $(tr '\n' ' ' <<<"$recorded"))"
  say "shared ledger verified: Access's records unchanged, Stock's in both ledgers"
}

provision() {
  if [ "$(q -At -c "SELECT to_regclass('public.roles') IS NOT NULL")" = t ]; then
    say "Access already installed"
  else
    install_access
  fi
  verify_access
  if [ "$source_" = rhino ] && [ "$(q -At -c "SELECT to_regclass('public.product_codes') IS NULL")" = t ]; then
    say "adding the SYNTHETIC Rhino Code product table (customer A stands in for an installation with Rhino Code)"
    q -1 -f tests/standalone/fixtures/rhino-product-codes.sql
  fi
  local others=""
  [ "$ledger_mode" = off ] || others="$(other_records)"
  DB_URL="$DB" STOCK_PRODUCT_SOURCE="$source_" STOCK_APP_URL="http://localhost:$app_port" bash "$installer" install
  verify_shared_ledger "$others"
}

reset_db() {
  say "resetting to an empty Supabase project (local only)"
  supabase db reset --workdir "$dir" --no-seed >/dev/null
  mark_owner
  q -c "NOTIFY pgrst, 'reload schema'"
}

# This environment's ownership record, and its marker on the database (a
# reset drops the comment, so every reset puts it back).
owner_file="$state_dir/$customer.owner.json"
mark_owner() {
  local work token
  work="$(cd "$dir" && pwd -P)"
  mkdir -p "$state_dir"
  if [ ! -s "$owner_file" ] || [ "$(node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(o.project+"|"+o.work)' "$owner_file")" != "$project_id|$work" ]; then
    token="$(openssl rand -hex 24)"
    (umask 077 && node -e 'const [f,project,customer,work,api,db,token]=process.argv.slice(1);require("fs").writeFileSync(f,JSON.stringify({schemaVersion:1,kind:"rhino-stock",project,customer,work,apiPort:+api,dbPort:+db,token},null,2)+"\n",{mode:0o600})' \
      "$owner_file" "$project_id" "$customer" "$work" "$api_port" "$db_port" "$token")
  fi
  chmod 600 "$owner_file"
  token="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).token)' "$owner_file")"
  [[ "$token" =~ ^[0-9a-f]{48}$ ]] || die "bad owner record $owner_file"
  q -o /dev/null -c "COMMENT ON DATABASE postgres IS 'rhino-stock disposable $project_id $token'"
}

case "$cmd" in
  start)
    if [ ! -s "$dir/supabase/signing_keys.json" ]; then
      # A key of its own: sessions signed by one environment are invalid in the other.
      key="$(supabase gen signing-key --algorithm ES256 2>/dev/null)"
      [[ "$key" == '{'*'"kty":"EC"'* ]] || die "could not generate a JWT signing key"
      (umask 077 && printf '[%s]\n' "$key" > "$dir/supabase/signing_keys.json")
    fi
    status_env >/dev/null || supabase start --workdir "$dir" -x "$SERVICES_OFF" >/dev/null
    DB="$(db_url)"
    mark_owner
    say "running: API http://127.0.0.1:$api_port, DB 127.0.0.1:$db_port (project $project_id)"
    ;;
  stop)
    supabase stop --workdir "$dir"
    ;;
  urls)
    env="$(status_env)" || die "$customer is not running"
    grep -E '^(API_URL|DB_URL|ANON_KEY|PUBLISHABLE_KEY|SERVICE_ROLE_KEY)=' <<<"$env"
    ;;
  reset)
    DB="$(db_url)"; reset_db
    ;;
  provision)
    DB="$(db_url)"; discover_access; provision
    ;;
  seed)
    DB="$(db_url)"
    q -1 -f tests/standalone/fixtures/test-data.sql
    q -c "NOTIFY pgrst, 'reload schema'"
    say "test fixture loaded"
    ;;
  rebuild)
    DB="$(db_url)"; discover_access; reset_db; provision
    DB_URL="$DB" bash "$installer" verify --expect-empty
    ;;
  prereq)
    DB="$(db_url)"; discover_access; reset_db
    fails() { # fails <label> <expected text>
      local out
      if out="$(DB_URL="$DB" STOCK_PRODUCT_SOURCE="$source_" bash scripts/stock-db.sh install 2>&1)"; then
        die "$1: Stock installed, but it must refuse"
      fi
      grep -q "$2" <<<"$out" || { echo "$out" >&2; die "$1: refused without saying '$2'"; }
      [ "$(q -At -c "SELECT to_regclass('public.stock_pieces') IS NULL AND to_regclass('private.stock_module_state') IS NULL AND to_regclass('public.product_stock') IS NULL")" = t ] \
        || die "$1: Stock objects were left behind"
      say "PASS $1: refused, nothing created"
    }
    fails "no Access at all" "Access prerequisites are missing or incompatible"
    say "installing only the Access baseline, without the module registry migration"
    first="$(bash "$ACCESS_REPO/scripts/db/install-plan.sh" | awk "NR==1" | cut -d'|' -f3)"
    q -o /dev/null -f "$ACCESS_REPO/$first"
    fails "Access without the registration API" "20261221000000"
    say "PASS invalid configuration: $(STOCK_PRODUCT_SOURCE= DB_URL="$DB" bash scripts/stock-db.sh install 2>&1 | tail -1)"
    reset_db; provision
    say "PASS installed once the real Access baseline and its migrations are present"
    ;;
  test-db)
    # Like tests/db/run.sh: always from a fresh installation and the fixture,
    # because the two-phones checks commit what they do.
    DB="$(db_url)"; discover_access; reset_db; provision
    DB_URL="$DB" bash scripts/stock-db.sh verify --expect-empty
    q -1 -f tests/standalone/fixtures/test-data.sql
    for suite in tests/db/stock_pieces tests/db/stock_racks tests/db/label_corrections tests/db/move_pieces \
                 tests/db/integrity tests/db/movement_review tests/db/inventory_view tests/standalone/db/registration \
                 "tests/standalone/db/products_$source_" tests/standalone/db/view-denial; do
      q -o /dev/null -f "$suite.sql"
      say "PASS $suite.sql"
    done
    # Product administration: whole in a standalone installation, refused elsewhere.
    if [ "$source_" = standalone ]; then admin_suites="tests/standalone/db/product_paths tests/standalone/db/product_admin tests/standalone/db/product_preview_discard"
    else admin_suites=tests/db/product_admin_refused; fi
    for suite in $admin_suites; do
      q -o /dev/null -f "$suite.sql"
      say "PASS $suite.sql"
    done
    DB_URL="$DB" bash tests/db/concurrency.sh
    if [ "$source_" = standalone ]; then
      DB_URL="$DB" bash tests/standalone/product-concurrency.sh
      q -c "NOTIFY pgrst, 'reload schema'"
      STOCK_STACK_DIR="$dir" node --test tests/standalone/product-rpc.test.ts >"$state_dir/product-rpc.log" 2>&1 \
        || { cat "$state_dir/product-rpc.log" >&2; die "tests/standalone/product-rpc.test.ts"; }
      say "PASS tests/standalone/product-rpc.test.ts ($(awk '/ pass [0-9]+$/ { print $NF }' "$state_dir/product-rpc.log") tests)"
    fi
    DB_URL="$DB" bash scripts/stock-db.sh security
    if [ "$source_" = standalone ]; then
      DB_URL="$DB" bash tests/standalone/preview-cleanup.sh
    else
      ! q -o /dev/null -f supabase/module/maintenance/preview-cleanup.sql 2>"$state_dir/cleanup.log" && grep -q 'Nothing to schedule' "$state_dir/cleanup.log" \
        && [ "$(q -At -c "SELECT to_regclass('cron.job') IS NULL")" = t ] || die "the cleanup of reviews must refuse this product source: $(cat "$state_dir/cleanup.log")"
      say "PASS the cleanup of reviews is refused: there are none in this product source"
    fi
    DB_URL="$DB" bash tests/standalone/activation.sh "$source_" "$(q -At -c "SELECT url FROM public.connected_apps WHERE key = 'stock'")"
    say "All database checks passed ($source_ product source)."
    ;;
  load)
    # A fresh installation with the test fixture: what the API and browser
    # suites start from (like tests/db/run.sh --load).
    DB="$(db_url)"; discover_access; reset_db; provision
    DB_URL="$DB" bash scripts/stock-db.sh verify --expect-empty
    q -1 -f tests/standalone/fixtures/test-data.sql
    q -c "NOTIFY pgrst, 'reload schema'"
    say "loaded: installation + test fixture"
    ;;
  test-api)
    bash "${BASH_SOURCE[0]}" load "$customer"
    STOCK_STACK_DIR="$dir" bash tests/api/run.sh
    ;;
  test-e2e)
    bash "${BASH_SOURCE[0]}" load "$customer"
    shift 2 || true
    STOCK_STACK_DIR="$dir" node_modules/.bin/playwright test "$@"
    ;;
  security)
    DB="$(db_url)"; DB_URL="$DB" bash scripts/stock-db.sh security
    ;;
  serve)
    DB="$(db_url)"
    STOCK_STACK_DIR="$dir" exec bash tests/serve.sh
    ;;
  target)
    DB="$(db_url)"
    [ -s "$owner_file" ] || die "no owner record: bash tests/standalone/env.sh start $customer"
    out="$state_dir/$customer.target.json"
    brand='{}'
    [ "$customer" = customer-a ] && brand='{"NEXT_PUBLIC_BRAND_NAME":"Alfa","NEXT_PUBLIC_BRAND_ORGANIZATION":"Vidrios Alfa (sintético)"}'
    node -e 'const [f,customerId,app,access,productSource,workdir,ownerFile,brand]=process.argv.slice(1);require("fs").writeFileSync(f,JSON.stringify({schemaVersion:1,customerId,appOrigin:app,accessOrigin:access,productSource,supabase:{workdir},ownership:{kind:"rhino-stock",ownerFile},brand:JSON.parse(brand)},null,2)+"\n")' \
      "$out" "$customer" "http://localhost:$app_port" "http://localhost:$access_port" "$source_" "$(cd "$dir" && pwd -P)" "$(cd "$state_dir" && pwd -P)/$customer.owner.json" "$brand"
    say "target file: $(cd "$state_dir" && pwd -P)/$customer.target.json"
    ;;
  *)
    sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d; s/^# \{0,1\}//'
    [ -z "$cmd" ] || exit 2
    ;;
esac

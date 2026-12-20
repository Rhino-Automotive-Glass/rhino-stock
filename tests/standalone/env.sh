#!/usr/bin/env bash
# Phase 1B disposable environments: two independent local Supabase projects.
#
#   bash tests/standalone/env.sh <command> [customer-a|customer-b]   (default customer-b)
#
#   customer-a  Access + Stock, Rhino-compatible product source over a SYNTHETIC
#               public.product_codes (tests/standalone/fixtures/rhino-product-codes.sql)
#               API :59611  DB :59612  app :3201
#   customer-b  Access + Stock, standalone product source, no Rhino Code
#               API :59621  DB :59622  app :3202
#
# Commands
#   start       start the local Supabase (own project id, ports, JWT signing key)
#   stop        stop it (its containers only; data kept in its Docker volume)
#   urls        print its API, database and keys (local values only)
#   reset       DESTRUCTIVE: wipe the database back to an empty Supabase project
#   provision   install Access (from $ACCESS_REPO, default ../rhino-access) unless
#               present, then Stock (scripts/stock-db.sh install). Re-runnable.
#   seed        load the optional test fixture (users, products, racks, a count)
#   rebuild     reset + provision + verify that the result is a clean installation
#   prereq      DESTRUCTIVE: prove Stock refuses a database without Access, and
#               one with Access but without the registry migration; ends provisioned
#   test-db     DESTRUCTIVE: rebuild, load the fixture, run every database suite
#   load        DESTRUCTIVE: rebuild and load the fixture (what API/e2e start from)
#   test-api    load, then the API suite (tests/api) against this environment
#   test-e2e    load, then the browser suite (tests/e2e) against this environment
#   security    run the security invariants
#   serve       run the app against this environment on port 3100
#
# Test hooks (tests/standalone/integrity.sh):
#   STOCK_INSTALLER=<path>/scripts/stock-db.sh   install with that copy of the installer
#   ACCESS_LEDGER=off   install Access without its provisioning ledger
#                       (emit-install.sh), the published install that has no
#                       private.platform_migrations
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
  customer-a) source_=rhino; app_port=3201 ;;
  customer-b) source_=standalone; app_port=3202 ;;
  *) die "unknown environment '$customer' (customer-a or customer-b)" ;;
esac
dir="tests/standalone/$customer"
config="$dir/supabase/config.toml"
ACCESS_REPO="${ACCESS_REPO:-$root/../rhino-access}"
SERVICES_OFF="studio,imgproxy,mailpit,logflare,vector,supavisor,edge-runtime,postgres-meta,realtime,storage-api"
state_dir="tests/standalone/.state"
installer="${STOCK_INSTALLER:-scripts/stock-db.sh}"
[[ "$(basename "$installer")" == stock-db.sh && -f "$installer" ]] || die "STOCK_INSTALLER must name a copy of scripts/stock-db.sh"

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

install_access() {
  [ -f "$ACCESS_REPO/scripts/db/emit-install.sh" ] || die "Access installer not found in $ACCESS_REPO (set ACCESS_REPO)"
  mkdir -p "$state_dir"
  {
    echo "access_repo=$(cd "$ACCESS_REPO" && pwd)"
    echo "access_commit=$(git -C "$ACCESS_REPO" rev-parse HEAD)"
    echo "access_uncommitted_files=$(git -C "$ACCESS_REPO" status --porcelain | wc -l | tr -d ' ')"
    echo "access_install_sql_sha256=$(bash "$ACCESS_REPO/scripts/db/emit-install.sh" | shasum -a 256 | cut -d' ' -f1)"
    bash "$ACCESS_REPO/scripts/db/install-plan.sh" | while IFS='|' read -r _m v path; do
      echo "access_file=$v $(shasum -a 256 "$ACCESS_REPO/$path" | cut -c1-16) $path"
    done
  } > "$state_dir/$customer.access"
  say "installing Access from $ACCESS_REPO ($(sed -n 's/^access_commit=//p' "$state_dir/$customer.access" | cut -c1-7), $(sed -n 's/^access_uncommitted_files=//p' "$state_dir/$customer.access") uncommitted file(s))"
  # As Access's own provisioner does (docs/platform/standalone-provisioning.md
  # in rhino-access, step 2): its ledger, then each file of its install plan
  # in its own transaction with its ledger row inside. The ledger DDL is read
  # from Access's scripts/db/access-db.sh, never written here.
  local ledger
  ledger="$(sed -n "/^ledger_sql=\$(cat <<'SQL'$/,/^SQL$/p" "$ACCESS_REPO/scripts/db/access-db.sh" 2>/dev/null | sed '1d;$d')"
  if [ -z "$ledger" ] || [ "${ACCESS_LEDGER:-on}" = off ]; then
    say "installing Access without its provisioning ledger: its plan as one stream (emit-install.sh)"
    bash "$ACCESS_REPO/scripts/db/emit-install.sh" | q -o /dev/null
    return
  fi
  q -o /dev/null <<<"$ledger"
  bash "$ACCESS_REPO/scripts/db/install-plan.sh" | while IFS='|' read -r module version path; do
    local file="$ACCESS_REPO/$path"
    [ "$(grep -c '^BEGIN;$' "$file")" = 1 ] && [ "$(grep -c '^COMMIT;$' "$file")" = 1 ] || die "$path: not one BEGIN;/COMMIT;"
    awk -v row="INSERT INTO private.platform_migrations (module, version, name, checksum) VALUES ('$module', '$version', '$(basename "$path")', '$(shasum -a 256 "$file" | cut -d' ' -f1)');" \
      '$0 == "COMMIT;" { print row } { print }' "$file" | q -o /dev/null
  done
  q -o /dev/null -c "SELECT private.access_set_app_url('access', 'http://localhost:3000')"
}

provision() {
  if [ "$(q -At -c "SELECT to_regclass('public.roles') IS NOT NULL")" = t ]; then
    say "Access already installed"
  else
    install_access
  fi
  if [ "$source_" = rhino ] && [ "$(q -At -c "SELECT to_regclass('public.product_codes') IS NULL")" = t ]; then
    say "adding the SYNTHETIC Rhino Code product table (customer A stands in for an installation with Rhino Code)"
    q -1 -f tests/standalone/fixtures/rhino-product-codes.sql
  fi
  DB_URL="$DB" STOCK_PRODUCT_SOURCE="$source_" STOCK_APP_URL="http://localhost:$app_port" bash "$installer" install
}

reset_db() {
  say "resetting to an empty Supabase project (local only)"
  supabase db reset --workdir "$dir" --no-seed >/dev/null
  q -c "NOTIFY pgrst, 'reload schema'"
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
    DB="$(db_url)"; provision
    ;;
  seed)
    DB="$(db_url)"
    q -1 -f tests/standalone/fixtures/test-data.sql
    q -c "NOTIFY pgrst, 'reload schema'"
    say "test fixture loaded"
    ;;
  rebuild)
    DB="$(db_url)"; reset_db; provision
    DB_URL="$DB" bash "$installer" verify --expect-empty
    ;;
  prereq)
    DB="$(db_url)"; reset_db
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
    DB="$(db_url)"; reset_db; provision
    DB_URL="$DB" bash scripts/stock-db.sh verify --expect-empty
    q -1 -f tests/standalone/fixtures/test-data.sql
    for suite in tests/db/stock_pieces tests/db/stock_racks tests/db/label_corrections tests/db/move_pieces \
                 tests/db/integrity tests/db/movement_review tests/standalone/db/registration \
                 "tests/standalone/db/products_$source_"; do
      q -o /dev/null -f "$suite.sql"
      say "PASS $suite.sql"
    done
    DB_URL="$DB" bash tests/db/concurrency.sh
    DB_URL="$DB" bash scripts/stock-db.sh security
    say "All database checks passed ($source_ product source)."
    ;;
  load)
    # A fresh installation with the test fixture: what the API and browser
    # suites start from (like tests/db/run.sh --load).
    DB="$(db_url)"; reset_db; provision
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
  *)
    sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d; s/^# \{0,1\}//'
    [ -z "$cmd" ] || exit 2
    ;;
esac

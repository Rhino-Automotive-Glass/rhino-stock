#!/usr/bin/env bash
# Loads the local test database and runs the database tests.
#
#   npm run test:db            load, then test
#   tests/db/run.sh --load     load only (used by the API and browser tests)
#
# Never touches a remote project: the URL comes from the local Supabase CLI
# stack and must point at this machine. Needs Docker, the Supabase CLI and psql.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

# Production structure, kept in the repo that owns the shared tables.
SCHEMA="${RHINO_SCHEMA:-../rhino-product-code-description/supabase/e2e/schema.sql}"
INVARIANTS="$(dirname "$SCHEMA")/../diagnostics/security-invariants.sql"
SERVICES_OFF="studio,imgproxy,mailpit,logflare,vector,supavisor,edge-runtime,postgres-meta,realtime,storage-api"

if [ ! -f "$SCHEMA" ]; then
  echo "[test-db] ERROR: $SCHEMA not found. Check out rhino-product-code-description next to this repo, or set RHINO_SCHEMA." >&2
  exit 1
fi

# STOCK_STACK_DIR=tests/standalone/legacy: the same replay in a separate
# disposable project (for verification runs). Default: tests/stack.
stack="${STOCK_STACK_DIR:-tests/stack}"
case "$stack" in
  tests/stack|tests/standalone/legacy) ;;
  *) echo "[test-db] ERROR: $stack is not a Rhino replay stack (tests/stack or tests/standalone/legacy)." >&2; exit 1 ;;
esac
status() { (cd "$stack" && supabase status -o env 2>/dev/null); }
status >/dev/null || (cd "$stack" && supabase start -x "$SERVICES_OFF" >/dev/null)

DB_URL="${DB_URL:-$(status | sed -n 's/^DB_URL="\(.*\)"$/\1/p')}"
case "$DB_URL" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *)
    echo "[test-db] ERROR: refusing a database that is not local." >&2
    exit 1
    ;;
esac

# Prints only errors, unless a caller asks for tuples with -At.
sql() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }

sql <<'SQL'
DROP SCHEMA IF EXISTS public CASCADE;
DROP SCHEMA IF EXISTS private CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
SQL
sql -o /dev/null -f "$SCHEMA"
# The copy is refreshed from production now and then, so it may already have
# some of this repo's migrations. Take Stock out of it, then apply every
# migration from the first Stock one on: a new migration needs no change here.
sql -f tests/db/without_stock.sql
sql -f tests/db/seed.sql
for file in supabase/migrations/*.sql; do
  [[ "$(basename "$file")" < 20261212000001 ]] && continue
  if [ "$(basename "$file")" = 20261214000001_stock_racks.sql ]; then
    # The racks migration has to find the racks that were already in use.
    sql -f tests/db/racks_before.sql
    sql -f "$file"
    sql -o /dev/null -f tests/db/racks_after.sql
  else
    sql -f "$file"
  fi
done
sql -f "$INVARIANTS"
sql -c "NOTIFY pgrst, 'reload schema'"
echo "[test-db] Loaded."
[ "${1:-}" = "--load" ] && exit 0

sql -o /dev/null -f tests/db/stock_pieces.sql
sql -o /dev/null -f tests/db/stock_racks.sql
sql -o /dev/null -f tests/db/label_corrections.sql
sql -o /dev/null -f tests/db/move_pieces.sql
sql -o /dev/null -f tests/db/integrity.sql
sql -o /dev/null -f tests/db/movement_review.sql
sql -o /dev/null -f tests/db/inventory_view.sql
sql -o /dev/null -f tests/standalone/db/view-denial.sql
sql -o /dev/null -f tests/standalone/db/products_rhino.sql
sql -o /dev/null -f tests/db/product_admin_refused.sql

DB_URL="$DB_URL" bash tests/db/concurrency.sh

echo "[test-db] All database checks passed."

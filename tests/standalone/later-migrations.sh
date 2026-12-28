#!/usr/bin/env bash
# How a module installation takes Stock migrations written after the baseline
# cut-off. Works on a scratch copy of scripts/ and supabase/ with a synthetic
# later migration (the repository has none yet), against customer B.
# DESTRUCTIVE for customer B's local test database only (rebuilt at the end).
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
say() { echo "[later-migrations] $*"; }
fail() { echo "[later-migrations] FAIL: $*" >&2; exit 1; }
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp -R scripts supabase "$work/"
mig="$work/supabase/migrations/20991231000001_stock_test_marker.sql"
cat > "$mig" <<'SQL'
-- Synthetic later Stock migration (test only, never in the repository).
BEGIN;
CREATE FUNCTION private.stock_test_marker() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION private.stock_test_marker() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
SQL

bash tests/standalone/env.sh start customer-b >/dev/null 2>&1
rebuild() {
  bash tests/standalone/env.sh rebuild customer-b > "$work/rebuild.log" 2>&1 \
    || { cat "$work/rebuild.log" >&2; fail "customer B could not be rebuilt"; }
}
rebuild
# This checkout's own project, whatever its ports: env.sh refuses any other address.
DB_URL="$(bash tests/standalone/env.sh urls customer-b | sed -n 's/^DB_URL="\(.*\)"$/\1/p')"
[ -n "$DB_URL" ] || fail "customer B has no local database"
export DB_URL STOCK_PRODUCT_SOURCE=standalone
q() { psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 -c "$1"; }
installer() { bash "$work/scripts/stock-db.sh" install 2>&1 || true; }

installer | grep -q '1 pending migration(s) applied' || fail "the later migration was not applied"
[ "$(q "SELECT private.stock_test_marker()")" = 1 ] || fail "its object is missing"
[ "$(q "SELECT count(*) FROM private.stock_schema_migrations WHERE version = '20991231000001' AND kind = 'migration'")" = 1 ] || fail "not in Stock's ledger"
[ "$(q "SELECT count(*) FROM private.platform_migrations WHERE module = 'stock' AND version = '20991231000001'")" = 1 ] || fail "not in the platform ledger"
bash "$work/scripts/stock-db.sh" verify >/dev/null || fail "verify after the migration"
say "PASS applied once, recorded in both ledgers, verified"

installer | grep -q '0 pending migration(s) applied' || fail "a second run applied something"
say "PASS a second run applies nothing"

echo '-- edited' >> "$mig"
installer | grep -q 'changed after it was applied here' || fail "an edited applied migration was accepted"
say "PASS an applied migration that was edited is refused"

rm "$mig"
installer | grep -q 'not in supabase/migrations' || fail "a ledger entry without its file was accepted"
say "PASS a database newer than the checkout is refused"

printf 'CREATE TABLE public.stock_bad_shape ();\n' > "$work/supabase/migrations/20991231000002_stock_bad.sql"
q "DELETE FROM private.stock_schema_migrations WHERE version = '20991231000001'; DELETE FROM private.platform_migrations WHERE version = '20991231000001'; DROP FUNCTION private.stock_test_marker();" >/dev/null
installer | grep -q 'must contain BEGIN; and COMMIT; once each' || fail "a file without BEGIN;/COMMIT; was accepted"
[ "$(q "SELECT to_regclass('public.stock_bad_shape') IS NULL")" = t ] || fail "the refused file changed the database"
say "PASS a file without its own BEGIN;/COMMIT; is refused before it runs"

rebuild
say "customer B rebuilt clean"

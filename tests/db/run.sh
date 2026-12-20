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

status() { (cd tests/stack && supabase status -o env 2>/dev/null); }
status >/dev/null || (cd tests/stack && supabase start -x "$SERVICES_OFF" >/dev/null)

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

# Two phones at once. The first session keeps its transaction open for a
# second, so the other one really does arrive in the middle of it.
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
as_editor="SET request.jwt.claims = '{\"sub\": \"00000000-0000-4000-8000-000000000003\", \"email\": \"editor@example.test\", \"role\": \"authenticated\"}'; SET ROLE authenticated;"
both() { # both <sql for the first phone> <sql for the second phone>
  sql -At -c "$as_editor BEGIN; $1; SELECT pg_sleep(1); COMMIT;" >"$OUT/a" &
  sleep 0.4
  sql -At -c "$as_editor $2;" >"$OUT/b"
  wait $!
}
expect() { # expect <label> <got> <want>
  [ "$2" = "$3" ] || { echo "[test-db] FAIL $1: got '$2', want '$3'" >&2; exit 1; }
}

print="SELECT string_agg(id::text, ',' ORDER BY id) FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 2, '20000000-0000-4000-8000-000000000001')"
both "$print" "$print"
expect "same print sent twice at once: same numbers" "$(sed -n 1p "$OUT/b")" "$(sed -n 1p "$OUT/a")"
expect "same print sent twice at once: two pieces" "$(sql -At -c 'SELECT count(*) FROM public.stock_pieces')" 2

piece="$(sql -At -c 'SELECT min(id) FROM public.stock_pieces')"
both "SELECT public.scan_stock_piece_in($piece, 'A14', gen_random_uuid()) ->> 'result'" \
  "SELECT public.scan_stock_piece_in($piece, 'B35', gen_random_uuid()) ->> 'result'"
expect "two phones, one piece: first phone" "$(sed -n 1p "$OUT/a")" added
expect "two phones, one piece: second phone" "$(sed -n 1p "$OUT/b")" duplicate_other_rack
expect "two phones, one piece: counted once" \
  "$(sql -At -c "SELECT count(*) FROM public.stock_piece_events WHERE piece_id = $piece AND action = 'scanned_in'")" 1

# Two people pick up the same piece at once: the first has it, and the
# second, who scanned it, takes it from that hand. Never two holders, never none.
as_admin="SET request.jwt.claims = '{\"sub\": \"00000000-0000-4000-8000-000000000002\", \"email\": \"admin@example.test\", \"role\": \"authenticated\"}'; SET ROLE authenticated;"
pick() { echo "SELECT public.pick_up_stock_pieces(ARRAY[$piece]::bigint[], gen_random_uuid(), $1, (SELECT id FROM public.stock_racks WHERE name='A14')) -> 'pieces' -> 0 ->> 'result'"; }
sql -At -c "$as_editor BEGIN; $(pick true); SELECT pg_sleep(1); COMMIT;" >"$OUT/a" &
sleep 0.4
sql -At -c "$as_admin $(pick true);" >"$OUT/b"
wait $!
expect "two people pick up one piece: first" "$(sed -n 1p "$OUT/a")" picked_up
expect "two people pick up one piece: second takes it" "$(sed -n 1p "$OUT/b")" taken
expect "two people pick up one piece: one holder" \
  "$(sql -At -c "SELECT status || '@' || holder FROM public.stock_pieces WHERE id = $piece")" in_hand@admin@example.test

# From two rack windows at once, the second is told who has it, and takes nothing.
sql -At -c "$as_admin SELECT public.put_down_stock_pieces(ARRAY[$piece]::bigint[], 'A14', gen_random_uuid()) ->> 'result'" >/dev/null
sql -At -c "$as_editor BEGIN; $(pick false); SELECT pg_sleep(1); COMMIT;" >"$OUT/a" &
sleep 0.4
sql -At -c "$as_admin $(pick false);" >"$OUT/b"
wait $!
expect "two windows, one piece: first" "$(sed -n 1p "$OUT/a")" picked_up
expect "two windows, one piece: second is told" "$(sed -n 1p "$OUT/b")" held_by_other
expect "two windows, one piece: one holder" \
  "$(sql -At -c "SELECT status || '@' || holder FROM public.stock_pieces WHERE id = $piece")" in_hand@editor@example.test

# Two concurrent replays must share one response, including the skipped ID.
put="SELECT public.put_down_stock_pieces(ARRAY[$piece,999999999]::bigint[], 'B35', '40000000-0000-4000-8000-000000000001')"
both "$put" "$put"
expect "concurrent put-down: same response" "$(sed -n 1p "$OUT/b")" "$(sed -n 1p "$OUT/a")"
expect "concurrent put-down: one event" \
  "$(sql -At -c "SELECT count(*) FROM public.stock_piece_events WHERE scan_id='40000000-0000-4000-8000-000000000001'")" 1

# Start reviewing before a count changes. The conditional UPDATE must still
# refuse it if the other transaction commits while the approval waits for a lock.
reviewed="$(sql -At -c 'SELECT updated_at FROM public.product_stock')"
sql -At -c "$as_editor BEGIN; UPDATE public.product_stock SET unidades_2=7; SELECT pg_sleep(1); COMMIT;" >"$OUT/a" &
sleep 0.4
sql -At -c "$as_admin UPDATE public.product_stock SET confirmado_por='admin@example.test' WHERE updated_at='$reviewed' RETURNING id;" >"$OUT/b"
wait $!
expect "concurrent approval: stale version" "$(cat "$OUT/b")" ""
expect "concurrent approval: remains unconfirmed" "$(sql -At -c 'SELECT confirmado_por IS NULL AND unidades_2=7 FROM public.product_stock')" t

# Registration is a single transaction, including two concurrent submissions.
register="SELECT id FROM public.register_stock_piece('10000000-0000-4000-8000-000000000001', 'B35', '30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002')"
both "$register" "$register"
expect "concurrent registration: same piece" "$(sed -n 1p "$OUT/b")" "$(sed -n 1p "$OUT/a")"
expect "concurrent registration: one entry" \
  "$(sql -At -c "SELECT count(*) FROM public.stock_piece_events WHERE scan_id='30000000-0000-4000-8000-000000000002' AND action='scanned_in'")" 1

echo "[test-db] All database checks passed."

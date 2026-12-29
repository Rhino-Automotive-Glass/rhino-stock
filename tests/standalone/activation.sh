#!/usr/bin/env bash
# The operator's check before activation (supabase/module/checks/activation.sql)
# and the list of people who do not see the inventory (inventory-viewers.sql).
# Every mistake is made inside a transaction that is rolled back: the database
# is the same afterwards, which is checked. Run by tests/standalone/env.sh
# test-db on a seeded installation. DB_URL must be local.
#
#   DB_URL=… bash tests/standalone/activation.sh <standalone|rhino> <origin>
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
case "${DB_URL:-}" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "[activation] ERROR: refusing a database that is not local." >&2; exit 1 ;;
esac
source_="${1:?source}" origin="${2:?origin}"
last="$(ls supabase/migrations | tail -1)"; last="${last%%_*}"
fail() { echo "[activation] FAIL $*" >&2; exit 1; }
q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
everything() {
  q -c "SELECT md5(string_agg(x, '')) FROM (SELECT to_jsonb(t)::text x FROM private.stock_schema_migrations t UNION ALL SELECT to_jsonb(t)::text FROM private.platform_migrations t
    UNION ALL SELECT to_jsonb(t)::text FROM private.stock_module_state t UNION ALL SELECT to_jsonb(t)::text FROM public.connected_apps t UNION ALL SELECT to_jsonb(t)::text FROM public.user_permissions t ORDER BY 1) s" \
    -c "SELECT to_regclass('cron.job') IS NULL"
}
# check <changes made first> <source> <origin> <migration> [cleanup]; its answer goes to $answer
check() {
  local args=(-v source="$2" -v origin="$3" -v migration="$4")
  [ -z "${5:-}" ] || args+=(-v cleanup="$5")
  answer="$(PGOPTIONS='-c client_min_messages=notice' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 "${args[@]}" -c BEGIN -c "$1" -f supabase/module/checks/activation.sql 2>&1)"
}
ready() { check "$2" "$source_" "$origin" "$last" "${3:-}" || fail "$1: $answer"; [[ "$answer" == *"READY:"* && "$answer" != *STOP* ]] || fail "$1: $answer"; }
stops() { # stops <what> <changes> <source> <origin> <migration> <text that must be in the answer> [cleanup]
  ! check "$2" "$3" "$4" "$5" "${7:-}" || fail "$1 was called ready"
  [[ "$answer" == *"$6"* && "$answer" != *READY* ]] || fail "$1: $answer"
}
says() { [[ "$answer" == *"$1"* ]] || fail "the answer lacks '$1': $answer"; }

before="$(everything)"
nothing='SELECT 1 WHERE false'
schedule="CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog; SELECT cron.schedule('stock-preview-cleanup', '*/10 * * * *', 'SELECT private.stock_purge_product_previews()')"
[ "$source_" = standalone ] || schedule="$nothing"

ready "an installation as the operator says" "$schedule"
says "ok   origin: Stock is registered at $origin"; says "ok   product source: $source_"; says "ok   migrations: up to $last"
says "ok   migrations: both ledgers say the same"; says "ok   clean-up:"; says "note launcher: Stock is shown"
says "note people: 6 with a role, 6 of them see the inventory"

ready "hidden in the launcher: a note, not a lock" "$schedule; UPDATE public.connected_apps SET is_active = false WHERE key = 'stock'"
says "note launcher: Stock is hidden"
deny="INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT u.id, p.id, false FROM auth.users u, public.permissions p
  WHERE u.email IN ('viewer@example.test', 'admin@example.test') AND p.app = 'stock' AND p.action = 'view' AND p.resource = 'inventory'"
ready "people without the permission are counted" "$schedule; $deny"
says "note people: 6 with a role, 4 of them see the inventory"

other=standalone; [ "$source_" = rhino ] || other=rhino
stops "another customer's address" "$schedule" "$source_" https://stock.other.example "$last" "STOP origin: this database registers Stock at $origin"
stops "no address" "$schedule; UPDATE public.connected_apps SET url = NULL WHERE key = 'stock'" "$source_" "$origin" "$last" "registers Stock at no address"
stops "Access at Stock's address" "$schedule; UPDATE public.connected_apps SET url = '$origin' WHERE key = 'access'" "$source_" "$origin" "$last" "access is registered at the same address"
stops "the other product source" "$schedule" "$other" "$origin" "$last" "STOP product source: installed with $source_, expected $other"
stops "a release whose migration is missing" "$schedule" "$source_" "$origin" 20991231000001 "STOP migrations: 20991231000001 is not applied here"
stops "an app older than the database" "$schedule" "$source_" "$origin" 20261228000001 "STOP migrations: the database is at $last"
stops "ledgers that disagree" "$schedule; DELETE FROM private.platform_migrations WHERE module = 'stock' AND version = '$last'" "$source_" "$origin" "$last" "the two ledgers do not say the same about $last"
stops "an address with a path" "$nothing" "$source_" "$origin/" "$last" "Say what this installation should be"
stops "a database without Stock's installation record" "ALTER TABLE private.stock_module_state RENAME TO away" "$source_" "$origin" "$last" "it looks like the Rhino database"
if [ "$source_" = standalone ]; then
  # preview-cleanup.sh, which runs before, leaves the extension.
  stops "no pg_cron" "DROP EXTENSION IF EXISTS pg_cron" "$source_" "$origin" "$last" "pg_cron is not enabled"
  ready "another scheduler" "$nothing" elsewhere
  says "note clean-up: another scheduler runs it"
  stops "no job" "$schedule; SELECT cron.unschedule('stock-preview-cleanup')" "$source_" "$origin" "$last" "the job stock-preview-cleanup is missing"
  stops "a job that does something else" "$schedule; SELECT cron.schedule('stock-preview-cleanup', '0 0 1 1 *', 'SELECT private.stock_purge_product_previews()')" "$source_" "$origin" "$last" "is not the one of maintenance/preview-cleanup.sql"
  stops "a job whose last run failed" "$schedule; INSERT INTO cron.job_run_details (jobid, runid, database, username, command, status, return_message, start_time)
    SELECT jobid, -run, current_database(), 'postgres', command, CASE run WHEN 1 THEN 'failed' ELSE 'succeeded' END, 'x', now() FROM cron.job, generate_series(1, 2) run WHERE jobname = 'stock-preview-cleanup'" "$source_" "$origin" "$last" "clean-up: the last run failed (failed at"
  stops "abandoned imports that stay" "$schedule; INSERT INTO private.stock_product_previews (actor_id, rows, digest, created_at, expires_at)
    SELECT gen_random_uuid(), '[]', 'x', now() - interval '3 hours', now() - interval '2 hours' FROM generate_series(1, 3)" "$source_" "$origin" "$last" "3 abandoned import(s) should be gone already"
fi

# Who does not see the inventory, and why: the same people that Access's functions refuse.
listed="$(q -c BEGIN -c "$deny; DELETE FROM public.role_permissions USING public.roles r, public.permissions p
  WHERE role_id = r.id AND permission_id = p.id AND r.name = 'approver' AND p.app = 'stock' AND p.action = 'view' AND p.resource = 'inventory'" -f supabase/module/checks/inventory-viewers.sql -c ROLLBACK)"
[ "$listed" = "admin@example.test|admin|denied to this person
approver@example.test|approver|not granted to the role, nor to this person
viewer@example.test|viewer|denied to this person" ] || fail "the list of people: $listed"
[ -z "$(q -f supabase/module/checks/inventory-viewers.sql)" ] || fail "people are listed when everybody sees the inventory"

[ "$(everything)" = "$before" ] || fail "the check changed the database"
echo "[activation] PASS: ready only when identity, address, products, migrations, both ledgers and the clean-up are as the operator says ($source_)"

#!/usr/bin/env bash
# The operator's check before activation (supabase/module/checks/activation.sql)
# and the list of people who do not see the inventory (inventory-viewers.sql).
# Every mistake is made inside a transaction that is rolled back: the database
# is the same afterwards, which is checked. Run by tests/standalone/env.sh
# test-db on a seeded installation. DB_URL must be local.
#
# The runs of the clean-up here are SYNTHETIC rows of pg_cron's history, for the
# cases that depend on time: now() is the same in the row and in the check, so
# the limits are exact. The scheduler itself: tests/standalone/preview-cleanup.sh.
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
  [ "$(q -c "SELECT to_regclass('cron.job') IS NULL")" = t ] || q -c "SELECT md5(concat((SELECT string_agg(to_jsonb(j)::text, ',' ORDER BY jobid) FROM cron.job j),
    (SELECT string_agg(to_jsonb(d)::text, ',' ORDER BY runid) FROM cron.job_run_details d)))"
}
# Some changes of pg_cron's tables need the server's own administrator, which
# only a local database lets in: after RESET ROLE, with as_admin. The rest, and
# always the check, runs as postgres.
admin_url="postgresql://supabase_admin:${DB_URL#postgresql://*:}"
as_admin=""
# check <changes made first> <source> <origin> <migration> [cleanup]; its answer goes to $answer
check() {
  local url="$DB_URL"; [ -z "$as_admin" ] || url="$admin_url"
  local args=(-v source="$2" -v origin="$3" -v migration="$4")
  [ -z "${5:-}" ] || args+=(-v cleanup="$5")
  answer="$(PGOPTIONS='-c client_min_messages=notice' psql "$url" -X -q -v ON_ERROR_STOP=1 "${args[@]}" -c BEGIN -c 'SET LOCAL ROLE postgres' -c "$1" -c 'SET LOCAL ROLE postgres' -f supabase/module/checks/activation.sql 2>&1)"
}
ready() { check "$2" "$source_" "$origin" "$last" "${3:-}" || fail "$1: $answer"; [[ "$answer" == *"READY:"* && "$answer" != *STOP* ]] || fail "$1: $answer"; }
stops() { # stops <what> <changes> <source> <origin> <migration> <text that must be in the answer> [cleanup]
  ! check "$2" "$3" "$4" "$5" "${7:-}" || fail "$1 was called ready"
  [[ "$answer" == *"$6"* && "$answer" != *READY* ]] || fail "$1: $answer"
  # That reason and no other: a fault is not found because of another one.
  [ "$(grep -o 'STOP ' <<<"$answer" | wc -l)" -le 1 ] || fail "$1 stopped for something else too: $answer"
  [[ "$answer" != *"$private"* ]] || fail "$1: the answer repeats what a run said"
}
says() { [[ "$answer" == *"$1"* ]] || fail "the answer lacks '$1': $answer"; }

before="$(everything)"
nothing='SELECT 1 WHERE false'
schedule="CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog; SELECT cron.schedule('stock-preview-cleanup', '*/10 * * * *', 'SELECT private.stock_purge_product_previews()')"
private="what a run said"
# run <status> <when it ended, SQL> [order] [its command, SQL]: one more run of the job, as pg_cron records it
run() { echo "; INSERT INTO cron.job_run_details (jobid, runid, database, username, command, status, return_message, start_time, end_time)
  SELECT jobid, 900000000 + ${3:-1}, database, username, ${4:-command}, '$1', '$private', now() - interval '1 hour', $2 FROM cron.job WHERE jobname = 'stock-preview-cleanup'"; }
clean="$schedule$(run succeeded "now() - interval '1 minute'")"
[ "$source_" = standalone ] || clean="$nothing"

ready "an installation as the operator says" "$clean"
says "ok   origin: Stock is registered at $origin"; says "ok   product source: $source_"; says "ok   migrations: up to $last"
says "ok   migrations: both ledgers say the same"; says "ok   clean-up:"; says "note launcher: Stock is shown"
says "note people: 6 with a role, 6 of them see the inventory"

ready "hidden in the launcher: a note, not a lock" "$clean; UPDATE public.connected_apps SET is_active = false WHERE key = 'stock'"
says "note launcher: Stock is hidden"
deny="INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT u.id, p.id, false FROM auth.users u, public.permissions p
  WHERE u.email IN ('viewer@example.test', 'admin@example.test') AND p.app = 'stock' AND p.action = 'view' AND p.resource = 'inventory'"
ready "people without the permission are counted" "$clean; $deny"
says "note people: 6 with a role, 4 of them see the inventory"

other=standalone; [ "$source_" = rhino ] || other=rhino
stops "another customer's address" "$clean" "$source_" https://stock.other.example "$last" "STOP origin: this database registers Stock at $origin"
stops "no address" "$clean; UPDATE public.connected_apps SET url = NULL WHERE key = 'stock'" "$source_" "$origin" "$last" "registers Stock at no address"
stops "Access at Stock's address" "$clean; UPDATE public.connected_apps SET url = '$origin' WHERE key = 'access'" "$source_" "$origin" "$last" "access is registered at the same address"
stops "the other product source" "$clean" "$other" "$origin" "$last" "STOP product source: installed with $source_, expected $other"
stops "a release whose migration is missing" "$clean" "$source_" "$origin" 20991231000001 "STOP migrations: 20991231000001 is not applied here"
stops "an app older than the database" "$clean" "$source_" "$origin" 20261228000001 "STOP migrations: the database is at $last"
stops "ledgers that disagree" "$clean; DELETE FROM private.platform_migrations WHERE module = 'stock' AND version = '$last'" "$source_" "$origin" "$last" "the two ledgers do not say the same about $last"
stops "an address with a path" "$nothing" "$source_" "$origin/" "$last" "Say what this installation should be"
stops "a database without Stock's installation record" "ALTER TABLE private.stock_module_state RENAME TO away" "$source_" "$origin" "$last" "it looks like the Rhino database"
if [ "$source_" = standalone ]; then
  cleanup() { stops "$1" "$2" "$source_" "$origin" "$last" "STOP clean-up: $3"; }
  # preview-cleanup.sh, which runs before, leaves the extension.
  cleanup "no pg_cron" "DROP EXTENSION IF EXISTS pg_cron" "pg_cron is not enabled"
  ready "another scheduler, said by the operator" "$nothing" elsewhere
  says "note clean-up: another scheduler runs it"; says "NOT checked here"

  # The job: exactly one, the published one, each time with a good recent run.
  cleanup "no job" "$clean; SELECT cron.unschedule('stock-preview-cleanup')" "the job stock-preview-cleanup is missing"
  cleanup "the job under another name" "$clean; SELECT cron.unschedule('stock-preview-cleanup'); SELECT cron.schedule('other', '*/10 * * * *', 'SELECT private.stock_purge_product_previews()')" "the job stock-preview-cleanup is missing"
  cleanup "a second job for the same work" "$clean; SELECT cron.schedule('other', '*/10 * * * *', 'select private.stock_purge_product_previews(9)')" "2 jobs"
  cleanup "another interval" "$clean; SELECT cron.schedule('stock-preview-cleanup', '0 0 1 1 *', 'SELECT private.stock_purge_product_previews()')" "the job stock-preview-cleanup is not the one of maintenance/preview-cleanup.sql: schedule"
  cleanup "another statement" "$schedule; SELECT cron.schedule('stock-preview-cleanup', '*/10 * * * *', 'SELECT private.stock_purge_product_previews(1)')$(run succeeded 'now()')" "the job stock-preview-cleanup is not the one of maintenance/preview-cleanup.sql: statement"
  as_admin=yes
  cleanup "the same name twice" "$clean; RESET ROLE; INSERT INTO cron.job (schedule, command, database, username, jobname) SELECT schedule, command, database, 'supabase_admin', jobname FROM cron.job WHERE jobname = 'stock-preview-cleanup'" "2 jobs"
  cleanup "a job that is off" "$clean; RESET ROLE; UPDATE cron.job SET active = false" "the job stock-preview-cleanup is off"
  cleanup "a job for another database" "$schedule; RESET ROLE; UPDATE cron.job SET database = 'template1'$(run succeeded 'now()')" "the job stock-preview-cleanup is not the one of maintenance/preview-cleanup.sql: database"
  cleanup "a job of somebody else" "$schedule; RESET ROLE; UPDATE cron.job SET username = 'supabase_admin'$(run succeeded 'now()')" "the job stock-preview-cleanup is not the one of maintenance/preview-cleanup.sql: owner"
  cleanup "jobs that cannot be read" "$clean; RESET ROLE; REVOKE pg_read_all_data FROM postgres; REVOKE ALL ON cron.job FROM postgres, PUBLIC" "pg_cron's jobs and runs cannot be read"
  cleanup "runs that cannot be read" "$clean; RESET ROLE; REVOKE pg_read_all_data FROM postgres; REVOKE ALL ON cron.job_run_details FROM postgres, PUBLIC" "pg_cron's jobs and runs cannot be read"
  cleanup "jobs of which only some are shown" "$clean; RESET ROLE; ALTER ROLE postgres NOBYPASSRLS" "pg_cron's jobs and runs cannot be read"
  as_admin=""

  cleanup "nothing to run" "$clean; ALTER FUNCTION private.stock_purge_product_previews(integer) RENAME TO stock_test_away" "what it needs is not in this database"

  # Its last finished run: it succeeded, at most 20 minutes ago.
  never="the job has not finished a run yet"
  cleanup "a job that never ran" "$schedule" "$never"
  for status in starting running connecting sending; do
    cleanup "only a run that is $status" "$schedule$(run $status NULL)" "$never"
  done
  cleanup "somebody cleaned by hand" "$schedule; SELECT private.stock_purge_product_previews()" "$never"
  cleanup "a run of another job" "$clean; UPDATE cron.job_run_details SET jobid = jobid + 1000 WHERE runid = 900000001" "$never"
  cleanup "the job did something else then" "$schedule$(run succeeded 'now()' 1 "'SELECT 1'")" "the last run was not of this job as it is now"
  as_admin=yes
  cleanup "the run was in another database" "$clean; RESET ROLE; UPDATE cron.job_run_details SET database = 'template1' WHERE runid = 900000001" "the last run was not of this job as it is now"
  cleanup "the run was somebody else's" "$clean; RESET ROLE; UPDATE cron.job_run_details SET username = 'supabase_admin' WHERE runid = 900000001" "the last run was not of this job as it is now"
  as_admin=""
  ready "a run that ended just now" "$schedule$(run succeeded 'now()')"
  ready "a run that ended 20 minutes ago" "$schedule$(run succeeded "now() - interval '20 minutes'")"
  cleanup "a moment more than 20 minutes" "$schedule$(run succeeded "now() - interval '20 minutes 0.000001 seconds'")" "the last run succeeded too long ago"
  cleanup "days ago" "$schedule$(run succeeded "now() - interval '3 days'")" "the last run succeeded too long ago"
  for when in "now() + interval '0.000001 seconds'" "now() + interval '1 day'" "'infinity'"; do
    cleanup "a run that ends at $when" "$schedule$(run succeeded "$when")" "the last run ended in the future"
  done
  cleanup "nobody knows when it ended" "$schedule$(run succeeded NULL)" "the last run does not say when it ended"
  cleanup "a status that does not exist" "$clean$(run lost 'now()' 2)" "the last run did not succeed"
  cleanup "it failed after a success" "$clean$(run failed 'now()' 2)" "the last run failed"
  cleanup "it failed when the server stopped" "$clean$(run failed NULL 2)" "the last run failed"
  cleanup "it failed and is trying again" "$clean$(run failed 'now()' 2)$(run running NULL 3)" "the last run failed"
  ready "it failed and then succeeded" "$schedule$(run failed "now() - interval '11 minutes'")$(run succeeded "now() - interval '1 minute'" 2)"
  says "ok   clean-up: every 10 minutes; the last run succeeded at"
  ready "another run is on its way" "$clean$(run running NULL 2)"
  cleanup "abandoned imports that stay" "$clean; INSERT INTO private.stock_product_previews (actor_id, rows, digest, created_at, expires_at)
    SELECT gen_random_uuid(), '[]', 'x', now() - interval '3 hours', now() - interval '2 hours' FROM generate_series(1, 3)" "3 abandoned import(s) should be gone already"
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

#!/usr/bin/env bash
# Cleanup of expired import reviews on an idle installation: scheduled with
# the operator's own file (supabase/module/maintenance/preview-cleanup.sql) and
# done by the database itself, with no app and nobody uploading anything. Run
# by tests/standalone/env.sh test-db on a seeded standalone installation, last:
# it commits what it does. DB_URL must be local.
# It is also the proof, with runs of the scheduler itself, that the check before
# activation (checks/activation.sql) waits for one that succeeded.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
case "${DB_URL:-}" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "[preview-cleanup] ERROR: refusing a database that is not local." >&2; exit 1 ;;
esac
q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
fail() { echo "[preview-cleanup] FAIL $*" >&2; exit 1; }
is() { [ "$2" = "$3" ] || fail "$1: got '$2', want '$3'"; }
until_is() { # until_is <what> <sql> <want>: up to 20 seconds, and without touching anything else
  local i; for i in $(seq 1 80); do [ "$(q -c "$2")" = "$3" ] && return; sleep 0.25; done
  fail "$1: got '$(q -c "$2")', want '$3'. Last runs: $(q -c "SELECT string_agg(status || ' ' || coalesce(return_message, ''), '; ') FROM (SELECT * FROM cron.job_run_details ORDER BY runid DESC LIMIT 3) x")"
}
boss="SET request.jwt.claims = '{\"sub\": \"00000000-0000-4000-8000-000000000001\", \"email\": \"super_admin@example.test\", \"role\": \"authenticated\"}'; SET ROLE authenticated;"
review() { q -c "$boss SELECT (p ->> 'preview_id') || '|' || (p ->> 'digest') FROM public.preview_stock_product_batch('[{\"sku\": \"$1\", \"name\": \"\", \"barcode\": null, \"active\": true}]') p"; }
confirm() { q -c "$boss SELECT public.confirm_stock_product_batch('$2', '${1%|*}', '${1#*|}')"; }
history() { q -c "SELECT md5(concat((SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_products x),
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM private.stock_product_changes x),
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY request_id) FROM private.stock_product_requests x)))"; }
count="SELECT count(*) FROM private.stock_product_previews"
schedule() { q -o /dev/null -f supabase/module/maintenance/preview-cleanup.sql; }
last="$(ls supabase/migrations | tail -1)"; last="${last%%_*}"
origin="$(q -c "SELECT url FROM public.connected_apps WHERE key = 'stock'")"
state="SELECT md5(concat((SELECT string_agg(to_jsonb(j)::text, ',' ORDER BY jobid) FROM cron.job j), (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM private.stock_product_previews x),
  (SELECT string_agg(to_jsonb(a)::text, ',' ORDER BY key) FROM public.connected_apps a)))"
# activation <what> <text of its answer> <exit status>: the operator's check, which must leave everything as it was
activation() {
  local answer status=0 was; was="$(q -c "$state")"
  answer="$(psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -v source=standalone -v origin="$origin" -v migration="$last" -f supabase/module/checks/activation.sql 2>&1)" || status=$?
  [[ "$status" = "$3" && "$answer" == *"$2"* ]] || fail "activation, $1: exit $status, $answer"
  is "activation changes nothing, $1" "$(q -c "$state")" "$was"
}
# The published job at another interval. "1 second": the test does not wait ten minutes.
every() { q -o /dev/null -c "SELECT cron.schedule('stock-preview-cleanup', '$1', 'SELECT private.stock_purge_product_previews()')"; }
last_status="SELECT status FROM cron.job_run_details WHERE status IN ('succeeded', 'failed') ORDER BY runid DESC LIMIT 1"
job="SELECT string_agg(jobname || '|' || schedule || '|' || command || '|' || username || '|' || database || '|' || active, ' ') FROM cron.job"

is "nothing is scheduled by installing" "$(q -c "SELECT to_regclass('cron.job') IS NULL")" t
q -o /dev/null -c "DELETE FROM private.stock_product_previews"
schedule
activation "scheduled, and it never ran" "STOP clean-up: the job has not finished a run yet" 3
q -o /dev/null -c "SELECT cron.unschedule('stock-preview-cleanup')"
done_="$(review CLEAN-1)"; receipt="$(confirm "$done_" a0000000-0000-4000-8000-000000000001)"
live="$(review CLEAN-2)"
# As they would be the next morning: 40 expired reviews of several people, and one cancelled.
q -c "INSERT INTO private.stock_product_previews (actor_id, rows, digest, created_at, expires_at)
  SELECT gen_random_uuid(), '[{\"sku\": \"OLD\"}]', 'x', now() - interval '12 hours', now() - interval '11 hours' FROM generate_series(1, 40)"
cancelled="$(review CLEAN-3)"
q -c "INSERT INTO private.stock_product_previews (actor_id, rows, digest, created_at, expires_at)
  SELECT gen_random_uuid(), '[{\"sku\": \"OLD\"}]', 'x', now() - interval '12 hours', now() - interval '11 hours' FROM generate_series(1, 40)"
q -o /dev/null -c "$boss SELECT public.discard_stock_product_preview('${cancelled%|*}')"
is "before: two reviews and forty expired" "$(q -c "$count")" 42
before="$(history)"

schedule
schedule
want="stock-preview-cleanup|*/10 * * * *|SELECT private.stock_purge_product_previews()|postgres|postgres|true"
is "one job, scheduled twice" "$(q -c "$job")" "$want"
every '1 second'
until_is "cleaned with nobody using the installation" "$count" 1
until_is "the runs are recorded" "SELECT bool_and(status = 'succeeded') AND count(*) > 0 FROM cron.job_run_details WHERE status NOT IN ('starting', 'running')" t
is "the live review stays" "$(q -c "SELECT string_agg(rows -> 0 ->> 'sku', ',') FROM private.stock_product_previews")" CLEAN-2
is "products, answers and the record stay" "$(history)" "$before"
is "an answered import keeps its answer" "$(confirm "$done_" a0000000-0000-4000-8000-000000000001)" "$receipt"
is "the live review can be imported" "$(confirm "$live" a0000000-0000-4000-8000-000000000002 | grep -c applied)" 1

# It fails for a while, says so, and catches up alone.
q -c "ALTER FUNCTION private.stock_purge_product_previews(integer) RENAME TO stock_test_away"
q -c "INSERT INTO private.stock_product_previews (actor_id, rows, digest, created_at, expires_at)
  SELECT gen_random_uuid(), '[]', 'x', now() - interval '3 hours', now() - interval '2 hours' FROM generate_series(1, 3)"
until_is "a failure is recorded" "$last_status" failed
is "and the overdue ones are seen" "$(q -c "SELECT count(*) FROM private.stock_product_previews WHERE expires_at < now() - interval '1 hour'")" 3
every '*/10 * * * *'
sleep 2 # a run that had already started
q -c "ALTER FUNCTION private.stock_test_away(integer) RENAME TO stock_purge_product_previews"
activation "the last run failed" "STOP clean-up: the last run failed" 3
every '1 second'
until_is "it catches up" "$count" 0
until_is "and says so" "$last_status" succeeded

# The installation is still exactly this release, and the API reaches none of it.
schedule
is "scheduled again: as the file says" "$(q -c "$job")" "$want"
activation "a real run succeeded" "READY:" 0
bash scripts/stock-db.sh verify >/dev/null
bash scripts/stock-db.sh drift >/dev/null
bash scripts/stock-db.sh security >/dev/null 2>&1
for role in anon authenticated service_role; do
  is "$role cannot schedule or clean" "$(q -c "SELECT has_function_privilege('$role', 'private.stock_purge_product_previews(integer)', 'EXECUTE') OR has_schema_privilege('$role', 'cron', 'USAGE')")" f
done
q -o /dev/null -c "SELECT cron.unschedule('stock-preview-cleanup')"
is "unscheduled" "$(q -c "SELECT count(*) FROM cron.job")" 0
echo "[preview-cleanup] PASS: scheduled by the operator's file, done by the database alone; live reviews, receipts and the record stay; ready to activate only after a run of the scheduler succeeded"

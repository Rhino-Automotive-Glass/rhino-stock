#!/usr/bin/env bash
# Product administration with two sessions at once (Phase 3A). In every race
# the first session keeps its transaction open until the second is really
# waiting for a lock, so the order is never left to timing. Run by
# tests/standalone/env.sh test-db on a seeded standalone installation; commits
# what it does. DB_URL must be local.
set -euo pipefail
case "${DB_URL:-}" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "[product-concurrency] ERROR: refusing a database that is not local." >&2; exit 1 ;;
esac
sql() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -At -v VERBOSITY=verbose "$@"; }
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
fail() { echo "[product-concurrency] FAIL $*" >&2; exit 1; }
expect() { [ "$2" = "$3" ] || fail "$1: got '$2', want '$3'"; }

as() { # as <n> <role name>: the settings of a signed-in person
  echo "SET request.jwt.claims = '{\"sub\": \"00000000-0000-4000-8000-00000000000$1\", \"email\": \"$2@example.test\", \"role\": \"authenticated\"}'; SET ROLE authenticated;"
}
root="$(as 1 super_admin)"; admin="$(as 2 admin)"; editor="$(as 3 editor)"; owner=""
# Until somebody waits for a lock; an error after five seconds.
hold="RESET ROLE; DO \$\$ BEGIN
  FOR i IN 1 .. 500 LOOP
    IF EXISTS (SELECT FROM pg_locks WHERE NOT granted) THEN RETURN; END IF;
    PERFORM pg_sleep(0.01);
  END LOOP;
  RAISE EXCEPTION 'nobody waited';
END \$\$;"
race() { # race <first person> <sql> <second person> <sql> [COMMIT|ROLLBACK]: answers in $OUT/a and $OUT/b
  rm -f "$OUT/started"
  { echo "$1 BEGIN; $2;"; echo "\\! touch '$OUT/started'"; echo "$hold ${5:-COMMIT};"; } | sql -v ON_ERROR_STOP=1 >"$OUT/a" 2>&1 &
  local first=$! i
  for i in $(seq 1 500); do [ -e "$OUT/started" ] && break; sleep 0.01; done
  echo "$3 $4;" | sql >"$OUT/b" 2>&1 || true
  wait "$first" || fail "first session: $(cat "$OUT/a")"
}
# "ok <value>", or the SQLSTATE and the code in DETAIL.
answer() {
  if grep -q '^ERROR:' "$1"; then
    echo "$(sed -n 's/^ERROR:  \([0-9A-Z]\{5\}\):.*/\1/p' "$1") $(sed -n 's/^DETAIL:.*"code": "\([a-z_]*\)".*/\1/p' "$1")" | sed 's/ *$//'
  else echo "ok $(sed -n 1p "$1")"; fi
}
one() { sql -v ON_ERROR_STOP=1 -c "$1"; }
version() { echo "$root SELECT i ->> 'version' FROM jsonb_array_elements(public.list_stock_products('$1', 'all', NULL, 100) -> 'items') i WHERE i ->> 'sku' = '$1';" | sql; }
preview() { # preview <person> <rows>: "<preview id>|<digest>"
  echo "$1 SELECT (p ->> 'preview_id') || '|' || (p ->> 'digest') FROM public.preview_stock_product_batch('$2') p;" | sql -v ON_ERROR_STOP=1
}
confirm() { echo "SELECT public.confirm_stock_product_batch('$1', '${2%|*}', '${2#*|}') $3"; }
row() { echo "{\"sku\": \"$1\", \"name\": \"$2\", \"barcode\": ${3:-null}, \"active\": true}"; }

# Two people edit the same product from the same version.
v="$(version ABC-100)"; id=10000000-0000-4000-8000-000000000006
edit() { echo "SELECT public.update_stock_product(gen_random_uuid(), '$id', '$v', '$1', NULL, true) ->> 'result'"; }
race "$root" "$(edit primero)" "$admin" "$(edit segundo)"
expect "simultaneous edits: first" "$(answer "$OUT/a")" "ok updated"
expect "simultaneous edits: second" "$(answer "$OUT/b")" "55000 stale_version"
expect "simultaneous edits: kept" "$(one "SELECT name FROM public.stock_products WHERE id = '$id'")" primero

# The same button twice.
create="SELECT public.create_stock_product('80000000-0000-4000-8000-000000000001', 'RACE-1', 'x', NULL, true)"
race "$root" "$create" "$root" "$create"
expect "duplicate submission: same answer" "$(sed -n 1p "$OUT/b")" "$(sed -n 1p "$OUT/a")"
expect "duplicate submission: once" "$(one "SELECT (SELECT count(*) FROM public.stock_products WHERE sku = 'RACE-1') || '/' || (SELECT count(*) FROM private.stock_product_changes WHERE sku = 'RACE-1')")" 1/1

# Two people create the same code, spelled differently.
new() { echo "SELECT public.create_stock_product(gen_random_uuid(), '$1', '$2', $3, true) ->> 'result'"; }
race "$root" "$(new RACE-2 uno NULL)" "$admin" "$(new race-2 dos NULL)"
expect "same new code: first" "$(answer "$OUT/a")" "ok created"
expect "same new code: second" "$(answer "$OUT/b")" "23505 taken"
race "$root" "$(new RACE-3 uno "'0555'")" "$admin" "$(new RACE-4 dos "'0555'")"
expect "same new barcode: second" "$(answer "$OUT/b")" "23505 taken"

# The owner's helper takes a code the preview found free, while the
# confirmation is on its way.
p="$(preview "$root" "[$(row RACE-5 importado)]")"
race "$owner" "SELECT private.stock_put_product('race-5', 'del dueño')" "$root" "$(confirm 80000000-0000-4000-8000-000000000002 "$p" "->> 'result'")"
expect "code taken before the confirmation" "$(answer "$OUT/b")" "55000 preview_stale"
expect "code taken: the owner's stays" "$(one "SELECT name FROM public.stock_products WHERE upper(sku) = 'RACE-5'")" "del dueño"
p="$(preview "$root" "[$(row RACE-6 importado '"0666"')]")"
race "$owner" "SELECT private.stock_put_product('OTHER-6', '', true, '0666')" "$root" "$(confirm 80000000-0000-4000-8000-000000000003 "$p" "->> 'result'")"
expect "barcode taken before the confirmation" "$(answer "$OUT/b")" "55000 preview_stale"
# The other way round the owner waits. The helper had already looked and found
# the code free, so it is refused, changes nothing, and works when run again.
p="$(preview "$root" "[$(row RACE-7 importado)]")"
put="SELECT private.stock_put_product('RACE-7', 'después') IS NOT NULL"
race "$root" "$(confirm 80000000-0000-4000-8000-000000000004 "$p" "->> 'result'")" "$owner" "$put"
expect "owner after the confirmation" "$(answer "$OUT/a")/$(answer "$OUT/b")" "ok applied/23505"
expect "owner after the confirmation: the import stays" "$(one "SELECT name FROM public.stock_products WHERE sku = 'RACE-7'")" importado
expect "owner again" "$(one "$put")" t

# Two people confirm batches that overlap, in opposite order.
p="$(preview "$root" "[$(row RACE-1 a), $(row RACE-2 a), $(row RACE-8 a)]")"
q="$(preview "$admin" "[$(row RACE-8 b), $(row RACE-2 b), $(row RACE-1 b)]")"
race "$root" "$(confirm 80000000-0000-4000-8000-000000000005 "$p" "->> 'result'")" "$admin" "$(confirm 80000000-0000-4000-8000-000000000006 "$q" "->> 'result'")"
expect "overlapping batches" "$(answer "$OUT/a")/$(answer "$OUT/b")" "ok applied/55000 preview_stale"
expect "overlapping batches: all of the first, none of the second" \
  "$(one "SELECT string_agg(name, '' ORDER BY sku) FROM public.stock_products WHERE sku IN ('RACE-1', 'RACE-2', 'RACE-8')")" aaa

# The same confirmation twice.
p="$(preview "$root" "[$(row RACE-9 a), $(row RACE-1 c)]")"
again="$(confirm 80000000-0000-4000-8000-000000000007 "$p" "")"
race "$root" "$again" "$root" "$again"
expect "confirmed twice at once: same answer" "$(sed -n 1p "$OUT/b")" "$(sed -n 1p "$OUT/a")"
expect "confirmed twice at once: recorded once" \
  "$(one "SELECT count(*) FROM private.stock_product_changes WHERE request_id = '80000000-0000-4000-8000-000000000007'")" 2

# Cancelling a review and confirming it (20261228000001). Whoever gets there
# first wins, and the other one is told the truth.
discard() { echo "SELECT public.discard_stock_product_preview('${1%|*}') $2"; }
left() { one "SELECT (SELECT count(*) FROM public.stock_products WHERE sku = '$1') || '/' || (SELECT count(*) FROM private.stock_product_changes WHERE sku = '$1')"; }
p="$(preview "$root" "[$(row CANCEL-1 a)]")"
race "$root" "$(discard "$p" "->> 'result'")" "$root" "$(confirm 80000000-0000-4000-8000-000000000011 "$p" "->> 'result'")"
expect "cancelled first" "$(answer "$OUT/a")/$(answer "$OUT/b")" "ok discarded/55000 preview_unavailable"
expect "cancelled first: no product, no record" "$(left CANCEL-1)" 0/0
p="$(preview "$root" "[$(row CANCEL-2 a)]")"
race "$root" "$(confirm 80000000-0000-4000-8000-000000000012 "$p" "::text")" "$root" "$(discard "$p" "::text")"
expect "confirmed first: cancelling answers with what it did" "$(sed -n 1p "$OUT/b")" \
  "$(one "SELECT jsonb_build_object('result', 'confirmed', 'request_id', '80000000-0000-4000-8000-000000000012', 'answer', '$(sed -n 1p "$OUT/a")'::jsonb)")"
expect "confirmed first: it stays, once" "$(left CANCEL-2)" 1/1
p="$(preview "$root" "[$(row CANCEL-3 a)]")"
race "$root" "$(confirm 80000000-0000-4000-8000-000000000013 "$p" "->> 'result'")" "$root" "$(discard "$p" "->> 'result'")" ROLLBACK
expect "the confirmation fails in the end: cancelled" "$(answer "$OUT/a")/$(answer "$OUT/b")" "ok applied/ok discarded"
echo "$root $(confirm 80000000-0000-4000-8000-000000000013 "$p" "");" | sql >"$OUT/b" 2>&1 || true
expect "and its request cannot be repeated" "$(answer "$OUT/b") $(left CANCEL-3)" "55000 preview_unavailable 0/0"
p="$(preview "$root" "[$(row CANCEL-4 a)]")"
race "$root" "$(discard "$p" "->> 'result'")" "$root" "$(discard "$p" "->> 'result'")"
expect "cancelled twice at once" "$(answer "$OUT/a")/$(answer "$OUT/b")" "ok discarded/ok discarded"

# The cleanup waits for nobody: not for a cancellation, not for a confirmation.
clean() { # clean <what> <sql of the open session>: the count it deleted, in $OUT/b
  rm -f "$OUT/open"
  { echo "$root BEGIN; $2;"; echo "\\! touch '$OUT/open'"; echo "SELECT pg_sleep(1); COMMIT;"; } | sql -v ON_ERROR_STOP=1 >"$OUT/a" 2>&1 &
  local first=$!
  for _ in $(seq 1 500); do [ -e "$OUT/open" ] && break; sleep 0.01; done
  echo "SET lock_timeout = '200ms'; SELECT private.stock_purge_product_previews();" | sql >"$OUT/b" 2>&1 || true
  wait "$first" || fail "$1: $(cat "$OUT/a")"
}
one "SELECT private.stock_purge_product_previews(10000)" >/dev/null
p="$(preview "$root" "[$(row CANCEL-5 a)]")"
clean "cancelling" "$(discard "$p" "->> 'result'")"
expect "cleanup during a cancellation" "$(answer "$OUT/a")/$(answer "$OUT/b")" "ok discarded/ok 0"
expect "cleanup after it" "$(one "SELECT private.stock_purge_product_previews()")" 1
p="$(preview "$root" "[$(row CANCEL-6 a)]")"
clean "confirming" "$(confirm 80000000-0000-4000-8000-000000000016 "$p" "->> 'result'")"
expect "cleanup during a confirmation" "$(answer "$OUT/a")/$(answer "$OUT/b") $(left CANCEL-6)" "ok applied/ok 0 1/1"

# The permission is taken away while the change waits for its turn.
deny="LOCK TABLE public.stock_products IN SHARE ROW EXCLUSIVE MODE;
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT '00000000-0000-4000-8000-000000000002', id, false FROM public.permissions WHERE app = 'stock' AND action = 'manage' AND resource = 'products'"
allow="DELETE FROM public.user_permissions WHERE user_id = '00000000-0000-4000-8000-000000000002'"
race "$owner" "$deny" "$admin" "$(new RACE-10 x NULL)"
expect "permission lost while waiting: create" "$(answer "$OUT/b")" 42501
one "$allow"
q="$(preview "$admin" "[$(row RACE-10 b)]")"
race "$owner" "$deny" "$admin" "$(confirm 80000000-0000-4000-8000-000000000008 "$q" "->> 'result'")"
expect "permission lost while waiting: confirm" "$(answer "$OUT/b")" 42501
one "$allow"
q="$(preview "$admin" "[$(row RACE-12 b)]")"
race "$owner" "SELECT FROM private.stock_product_previews WHERE id = '${q%|*}' FOR UPDATE; ${deny#*;}" "$admin" "$(discard "$q" "->> 'result'")"
expect "permission lost while waiting: cancel" "$(answer "$OUT/b") $(one "SELECT expires_at > now() FROM private.stock_product_previews WHERE id = '${q%|*}'")" "42501 t"
one "$allow"
expect "permission lost while waiting: nothing written" "$(one "SELECT count(*) FROM public.stock_products WHERE sku = 'RACE-10'")" 0

# While a change is open, everybody else searches, prints and reads.
{ echo "$root BEGIN; $(new RACE-11 x NULL);"; echo "\\! touch '$OUT/open'"; echo "SELECT pg_sleep(1.5); COMMIT;"; } | sql >"$OUT/a" 2>&1 &
for _ in $(seq 1 500); do [ -e "$OUT/open" ] && break; sleep 0.01; done
echo "SET lock_timeout = '200ms'; $editor
  SELECT count(*) FROM public.search_stock_products('RQ00003', 5);
  SELECT count(*) FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid());
  $admin SELECT (public.list_stock_products('RACE-11', 'all', NULL, 5) ->> 'total');" | sql >"$OUT/b" 2>&1
wait $!
expect "an open change blocks no reader and no label" "$(tr '\n' ' ' <"$OUT/b")" "1 1 0 "

echo "[product-concurrency] PASS: 16 races, each with a session that really waited, and 3 that must not wait"

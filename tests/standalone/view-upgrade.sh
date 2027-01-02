#!/usr/bin/env bash
# An installation of the previous release (Phase 3, exactly as at $PHASE3: its
# own installer, module and migrations), in use, that takes
# supabase/migrations/20261228000002_stock_inventory_view_permission.sql.
# For both product sources: what a denied viewer read before it; an upgrade that
# fails and leaves nothing; the retry; both ledgers; an administrator's own
# grants and denials; products, labels, history and counts; and a repeat.
#
#   bash tests/standalone/view-upgrade.sh [customer-a|customer-b]   (default: both)
#
# DESTRUCTIVE for those customers' local test databases only (rebuilt at the
# end). Needs the repository's history for $PHASE3.
set -euo pipefail
export LC_ALL=C
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
PHASE3=f6c8d93
file=20261228000002_stock_inventory_view_permission.sql

[ $# -gt 0 ] || { bash "$0" customer-b; exec bash "$0" customer-a; }
customer="$1"
case "$customer" in
  customer-a) src=rhino ;;
  customer-b) src=standalone ;;
  *) echo "usage: $0 [customer-a|customer-b]" >&2; exit 1 ;;
esac
say() { echo "[view-upgrade:$customer] $*"; }
fail() { echo "[view-upgrade:$customer] FAIL: $*" >&2; exit 1; }
work="$(mktemp -d "${TMPDIR:-/tmp}/stock-view-upgrade.XXXXXX")"; trap 'rm -rf "$work"' EXIT

mkdir "$work/old" "$work/new" "$work/broken"
git archive "$PHASE3" scripts/stock-db.sh supabase/module supabase/migrations | tar -x -C "$work/old" \
  || fail "the Phase 3 files at $PHASE3 cannot be read from this repository's history"
[ ! -e "$work/old/supabase/migrations/$file" ] || fail "$PHASE3 already has $file"
# Every file that a Phase 3 installation recorded is still the same one here.
for f in "$work/old/supabase/migrations"/*.sql "$work/old/supabase/module/baseline/stock.sql" "$work/old/supabase/module/register.sql" "$work/old/supabase/module/products"/*.sql; do
  cmp -s "$f" "${f#"$work/old/"}" || fail "${f#"$work/old/"} is not the one released in $PHASE3"
done
for t in new broken; do mkdir "$work/$t/scripts" "$work/$t/supabase"; cp scripts/stock-db.sh "$work/$t/scripts/"; cp -R supabase/module supabase/migrations "$work/$t/supabase/"; done
perl -0pi -e 's/\nCOMMIT;\s*\z/\nSELECT 1 \/ 0;\nCOMMIT;\n/' "$work/broken/supabase/migrations/$file"
grep -q 'SELECT 1 / 0;' "$work/broken/supabase/migrations/$file" || fail "could not prepare the failing migration"

bash tests/standalone/env.sh start "$customer" >/dev/null 2>&1
export DB_URL STOCK_PRODUCT_SOURCE="$src"
DB_URL="$(bash tests/standalone/env.sh urls "$customer" | sed -n 's/^DB_URL="\(.*\)"$/\1/p')"
q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
S() { local t="$1"; shift; bash "$work/$t/scripts/stock-db.sh" "$@" > "$work/log" 2>&1; }
is() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; }
rows() { q -c "SELECT md5(coalesce(string_agg(to_jsonb(x)::text, ',' ORDER BY to_jsonb(x)::text), '')) FROM $1 x"; }
products=public.product_codes; [ "$src" = rhino ] || products=public.stock_products
business() { for t in $products public.stock_pieces public.stock_piece_events public.stock_racks public.stock_areas public.product_stock private.stock_put_down_requests auth.users public.user_roles public.connected_apps; do rows "$t"; done | tr '\n' ' '; }
access() { for t in public.roles public.permissions public.role_permissions public.user_permissions; do rows "$t"; done | tr '\n' ' '; }
ledgers() { rows private.stock_schema_migrations; rows private.stock_module_state; rows private.platform_migrations; }
earlier() { q -c "SELECT version, kind, name, sha256, applied_at FROM private.stock_schema_migrations WHERE version < '${file%%_*}' ORDER BY version" -c "SELECT * FROM private.platform_migrations WHERE NOT (module = 'stock' AND version >= '${file%%_*}') ORDER BY module, version"; }
catalog() { q -v scope=stock -f supabase/module/checks/catalog.sql; }
everything() { { business; access; ledgers; catalog; } | shasum -a 256; }
# What a person reads: pieces, history, counts, and how many places and racks.
as() { q -c "SELECT set_config('request.jwt.claims', json_build_object('sub', id, 'email', email, 'role', 'authenticated')::text, false) FROM auth.users WHERE email = '$1@example.test'" -c 'SET ROLE authenticated' -c "$2" | tail -n +2; }
reads() { as "$1" "SELECT concat_ws('/', (SELECT count(*) FROM public.stock_pieces), (SELECT count(*) FROM public.stock_piece_events), (SELECT count(*) FROM public.stock_manual_counts()), (SELECT count(*) FROM public.stock_piece_counts), (SELECT count(*) FROM public.stock_racks))"; }

STOCK_INSTALLER="$work/old/scripts/stock-db.sh" bash tests/standalone/env.sh rebuild "$customer" > "$work/log" 2>&1 \
  || { cat "$work/log" >&2; fail "the Phase 3 installation could not be built"; }
q -1 -o /dev/null -f tests/standalone/fixtures/test-data.sql
S old verify || fail "Phase 3 does not verify: $(cat "$work/log")"
is "Phase 3 migrations" "$(q -c "SELECT string_agg(version, ' ' ORDER BY version) FROM private.stock_schema_migrations WHERE kind = 'migration'")" "20261227000001 20261228000001"
is "the Phase 3 catalog" "$(catalog)" "$(git show "$PHASE3:supabase/module/expected/catalog-$src.txt")"

# A customer in use: labels, history, a piece in a hand, a stored put-down
# answer, a count, and an administrator's own choices: view denied to the
# viewer and to an admin, taken from a role, and given to one person of it.
as editor "SELECT count(*) FROM public.print_stock_labels('10000000-0000-4000-8000-000000000004', 3, gen_random_uuid());" >/dev/null
first="$(q -c "SELECT min(id) FROM public.stock_pieces WHERE status = 'printed' AND created_by = 'editor@example.test'")"
put=90000000-0000-4000-8000-000000000011
as editor "SELECT public.scan_stock_piece_in($first, 'A14', gen_random_uuid()); SELECT public.scan_stock_piece_in($first + 1, 'A14', gen_random_uuid());
  SELECT public.pick_up_stock_pieces(ARRAY[$first, $first + 1], gen_random_uuid());" >/dev/null
stored="$(as editor "SELECT public.put_down_stock_pieces(ARRAY[$first], 'A14', '$put')")"
as editor "INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por) VALUES ('UPGRADE', 'A14', 7, 'editor@example.test', 'editor@example.test', 'editor@example.test')"
q <<'SQL'
INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT u.id, p.id, x.granted
  FROM (VALUES ('viewer', 'view', 'inventory', false), ('viewer', 'print', 'labels', true), ('admin', 'view', 'inventory', false),
    ('quality_assurance', 'view', 'inventory', true)) x(who, action, resource, granted)
  JOIN auth.users u ON u.email = x.who || '@example.test'
  JOIN public.permissions p ON p.app = 'stock' AND p.action = x.action AND p.resource = x.resource;
DELETE FROM public.role_permissions rp USING public.roles r, public.permissions p
 WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name IN ('approver', 'quality_assurance') AND p.app = 'stock' AND p.action = 'view';
SQL
all="$(reads super_admin)"
[[ "$all" =~ ^[1-9][0-9]*(/[1-9][0-9]*){4}$ ]] || fail "nothing to read on some surface: $all"
for who in viewer admin approver quality_assurance; do is "before: $who reads everything, denied or not" "$(reads $who)" "$all"; done
say "PASS Phase 3, in use: people denied stock.view.inventory read everything ($all: pieces/events/counts/totals/racks)"

before_business="$(business)"; before_access="$(access)"; before_earlier="$(earlier)"; before="$(everything)"
# Without the permission in Access nobody could be let in: refused, whole.
{ echo 'BEGIN;'; echo "DELETE FROM public.permissions WHERE app = 'stock' AND action = 'view' AND resource = 'inventory';"; grep -vE '^(BEGIN|COMMIT);$' "supabase/migrations/$file"; echo 'ROLLBACK;'; } > "$work/unregistered.sql"
! q -f "$work/unregistered.sql" > "$work/log" 2>&1 || fail "accepted without stock.view.inventory in Access"
grep -q 'no single permission stock.view.inventory' "$work/log" || fail "refused for another reason: $(cat "$work/log")"
is "after that refusal" "$(everything)" "$before"

! S broken install || fail "a failing migration was accepted"
grep -q 'rolled back with its ledger records' "$work/log" || fail "the failure does not say what happened: $(cat "$work/log")"
is "after the failed upgrade" "$(everything)" "$before"
S old verify || fail "after the failed upgrade the previous release does not verify"
! q -f supabase/module/checks/verify.sql >/dev/null 2>&1 || fail "this release's full check passed without its migration"
! S new security || fail "the security check passed with the previous read policies"
grep -q 'do not ask for stock.view.inventory' "$work/log" || fail "the security check fails for another reason: $(cat "$work/log")"
S new status && grep -q "${file%%_*}" "$work/log" || fail "the pending step is not reported: $(cat "$work/log")"
say "PASS failed upgrade: nothing changed, the previous release still verifies, the pending step is reported"

S new install || fail "retry: $(cat "$work/log")"
grep -q '2 pending migration(s) applied' "$work/log" || fail "the view and scan migrations were not applied: $(cat "$work/log")"
for check in verify drift security; do S new $check || fail "after the upgrade: $check: $(cat "$work/log")"; done
is "both ledgers" "$(q -c "SELECT (s.sha256 = p.checksum) || ' ' || s.sha256 || ' ' || p.name FROM private.stock_schema_migrations s
  JOIN private.platform_migrations p ON p.module = 'stock' AND p.version = s.version WHERE s.version = '${file%%_*}'")" \
  "true $(shasum -a 256 "supabase/migrations/$file" | cut -d' ' -f1) $file"
is "the earlier records of both ledgers, whole" "$(earlier)" "$before_earlier"
is "products, labels, history, counts, people and the application" "$(business)" "$before_business"
is "roles, permissions, grants and denials" "$(access)" "$before_access"
for who in super_admin editor quality_assurance; do is "after: $who" "$(reads $who)" "$all"; done
is "after: a denied viewer who prints" "$(reads viewer)" 0/0/0/0/0
is "after: an approver, whose role lost it" "$(reads approver)" 0/0/0/0/0
is "after: a denied admin keeps the rack list" "$(reads admin)" "0/0/0/0/${all##*/}"
is "a put-down from before the upgrade, sent again" "$(as editor "SELECT public.put_down_stock_pieces(ARRAY[$first], 'A14', '$put')")" "$stored"
say "PASS retry: applied with the scan migration, in both ledgers, verified, no drift; records, grants and denials as they were; the denials count"

after="$(everything)"
S new install || fail "repeat: $(cat "$work/log")"
is "a repeated install" "$(everything)" "$after"
bash tests/standalone/env.sh provision "$customer" > "$work/log" 2>&1 || fail "repeated provisioning: $(cat "$work/log")"
is "repeated provisioning, Access included" "$(everything)" "$after"
say "PASS a repeated install and a repeated provisioning change nothing"

bash tests/standalone/env.sh rebuild "$customer" > "$work/log" 2>&1 || { cat "$work/log" >&2; fail "the final rebuild failed"; }
say "rebuilt clean with this checkout"

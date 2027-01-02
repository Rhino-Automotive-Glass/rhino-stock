#!/usr/bin/env bash
# An installation of the previous release (Phase 2, exactly as at $PHASE2:
# its own installer, module and migrations) that takes product administration,
# supabase/migrations/20261227000001_stock_product_admin.sql, and the
# cancellation of import reviews, 20261228000001_stock_product_preview_discard.sql.
# For both product sources: failed upgrade, resume, repeat, both ledgers, an
# administrator's own grants and denials, and existing products, labels and
# history. What this release has after those two goes in behind them (its own
# suite: view-upgrade.sh). Then the same from in between: an installation that has the first
# one, in use, with imports done and reviews open, and takes the second.
#
#   bash tests/standalone/product-upgrade.sh [customer-a|customer-b]   (default: both)
#
# DESTRUCTIVE for those customers' local test databases only (rebuilt at the
# end). Needs the repository's history for $PHASE2.
set -euo pipefail
export LC_ALL=C
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
PHASE2=7279eea
file=20261227000001_stock_product_admin.sql
discard=20261228000001_stock_product_preview_discard.sql
view=20261228000002_stock_inventory_view_permission.sql
PHASE3=f6c8d93 # the release that ends with $discard

[ $# -gt 0 ] || { bash "$0" customer-b; exec bash "$0" customer-a; }
customer="$1"
case "$customer" in
  customer-a) src=rhino ;;
  customer-b) src=standalone ;;
  *) echo "usage: $0 [customer-a|customer-b]" >&2; exit 1 ;;
esac
say() { echo "[product-upgrade:$customer] $*"; }
fail() { echo "[product-upgrade:$customer] FAIL: $*" >&2; exit 1; }
work="$(mktemp -d "${TMPDIR:-/tmp}/stock-upgrade.XXXXXX")"; trap 'rm -rf "$work"' EXIT

mkdir "$work/old" "$work/new" "$work/broken" "$work/half"
git archive "$PHASE2" scripts/stock-db.sh supabase/module supabase/migrations | tar -x -C "$work/old" \
  || fail "the Phase 2 files at $PHASE2 cannot be read from this repository's history"
[ ! -e "$work/old/supabase/migrations/$file" ] || fail "$PHASE2 already has $file"
for t in new broken half; do mkdir "$work/$t/scripts"; cp scripts/stock-db.sh "$work/$t/scripts/"; mkdir "$work/$t/supabase"; cp -R supabase/module supabase/migrations "$work/$t/supabase/"; done
# broken: the first one fails. half: the first one goes in and the second fails.
for f in "$work/broken/supabase/migrations/$file" "$work/half/supabase/migrations/$discard"; do
  perl -0pi -e 's/\nCOMMIT;\s*\z/\nSELECT 1 \/ 0;\nCOMMIT;\n/' "$f"
  grep -q 'SELECT 1 / 0;' "$f" || fail "could not prepare the failing migration"
done

bash tests/standalone/env.sh start "$customer" >/dev/null 2>&1
export DB_URL STOCK_PRODUCT_SOURCE="$src"
DB_URL="$(bash tests/standalone/env.sh urls "$customer" | sed -n 's/^DB_URL="\(.*\)"$/\1/p')"
q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
S() { local t="$1"; shift; bash "$work/$t/scripts/stock-db.sh" "$@" > "$work/log" 2>&1; }
is() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; }
rows() { q -c "SELECT md5(coalesce(string_agg(to_jsonb(x)::text, ',' ORDER BY to_jsonb(x)::text), '')) FROM $1 x"; }
products=public.product_codes; [ "$src" = rhino ] || products=public.stock_products
# Everything an upgrade must leave alone.
business() { for t in $products public.stock_pieces public.stock_piece_events public.stock_racks public.stock_areas public.product_stock auth.users public.user_roles public.connected_apps; do rows "$t"; done | tr '\n' ' '; }
config() { q -c "SELECT string_agg(x, ' ' ORDER BY x) FROM (
    SELECT r.name || ':' || p.action || '.' || p.resource FROM public.role_permissions rp JOIN public.roles r ON r.id = rp.role_id
      JOIN public.permissions p ON p.id = rp.permission_id WHERE p.app = 'stock'
    UNION ALL SELECT u.email || ':' || p.action || '.' || p.resource || '=' || up.granted FROM public.user_permissions up
      JOIN auth.users u ON u.id = up.user_id JOIN public.permissions p ON p.id = up.permission_id) t(x)"; }
ledgers() { rows private.stock_schema_migrations; rows private.stock_module_state; rows private.platform_migrations; }
catalog() { q -v scope=stock -f supabase/module/checks/catalog.sql; }
everything() { { business; config; ledgers; catalog; } | shasum -a 256; }
totals() { q -c "SELECT count(DISTINCT p.id) || '/' || count(rp.id) FROM public.permissions p LEFT JOIN public.role_permissions rp ON rp.permission_id = p.id WHERE p.app = 'stock'"; }
history() { q -c "SET stock.verify.scope = 'history'" -f supabase/module/checks/verify.sql >/dev/null 2>&1; }
phase2() {
  STOCK_INSTALLER="$work/old/scripts/stock-db.sh" bash tests/standalone/env.sh rebuild "$customer" > "$work/log" 2>&1 \
    || { cat "$work/log" >&2; fail "the Phase 2 installation could not be built"; }
  q -1 -o /dev/null -f tests/standalone/fixtures/test-data.sql
}

phase2
is "Phase 2 records" "$(q -c "SELECT string_agg(version, ' ' ORDER BY version) FROM private.stock_schema_migrations")" "20261220000001 product-source registration"
is "Phase 2 permissions and grants" "$(totals)" 8/26
# A customer in use: labels, history, and an administrator's own choices.
q -o /dev/null <<'SQL'
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-000000000003", "email": "editor@example.test", "role": "authenticated"}', false);
SET ROLE authenticated;
SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000004', 2, gen_random_uuid());
SELECT public.scan_stock_piece_in((SELECT min(id) FROM public.stock_pieces), 'A14', gen_random_uuid());
RESET ROLE;
DELETE FROM public.role_permissions rp USING public.roles r, public.permissions p
 WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = 'admin' AND p.app = 'stock' AND p.action = 'print';
INSERT INTO public.role_permissions (role_id, permission_id) SELECT r.id, p.id FROM public.roles r, public.permissions p
 WHERE r.name = 'viewer' AND p.app = 'stock' AND p.action = 'scan';
INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT '00000000-0000-4000-8000-000000000001', id, false
  FROM public.permissions WHERE app = 'stock' AND action = 'manage' AND resource = 'racks';
SQL
before_business="$(business)"; before_config="$(config)"; before_catalog="$(catalog)"; before="$(everything)"
S old verify || fail "Phase 2 does not verify: $(cat "$work/log")"

! S broken install || fail "a failing migration was accepted"
grep -q 'rolled back with its ledger records' "$work/log" || fail "the failure does not say what happened: $(cat "$work/log")"
is "after the failed upgrade" "$(everything)" "$before"
S old verify || fail "after the failed upgrade the previous release does not verify"
history || fail "after the failed upgrade the new release's history check does not pass"
! q -f supabase/module/checks/verify.sql >/dev/null 2>&1 || fail "the new release's full check passed without its migration"
S new status && grep -q '20261227000001' "$work/log" && grep -q '20261228000001' "$work/log" || fail "the pending steps are not reported: $(cat "$work/log")"
say "PASS failed upgrade: nothing changed, the previous release still verifies, the pending steps are reported"

S new install || fail "resuming: $(cat "$work/log")"
grep -q '4 pending migration(s) applied' "$work/log" || fail "the migrations were not applied"
complete() { # this release, whole: objects, catalog, security, and both files in both ledgers
  S new verify || fail "$1: $(cat "$work/log")"
  S new drift || fail "$1: the catalog is not the expected one: $(cat "$work/log")"
  S new security || fail "$1: security: $(cat "$work/log")"
  local f
  for f in "$file" "$discard" "$view" "20270102000001_stock_scan_batch.sql"; do
    is "$1: both ledgers" "$(q -c "SELECT (s.sha256 = p.checksum) || ' ' || s.sha256 || ' ' || p.name FROM private.stock_schema_migrations s
      JOIN private.platform_migrations p ON p.module = 'stock' AND p.version = s.version WHERE s.version = '${f%%_*}'")" \
      "true $(shasum -a 256 "supabase/migrations/$f" | cut -d' ' -f1) $f"
  done
}
complete "after the upgrade"
is "products, labels, history, counts, people and the application" "$(business)" "$before_business"
if [ "$src" = standalone ]; then
  is "own choices kept, two default grants added" "$(config)" "$(tr ' ' '\n' <<<"$before_config admin:manage.products super_admin:manage.products" | sort | tr '\n' ' ' | sed 's/ $//')"
  is "nine permissions" "$(totals)" 9/28
else
  is "own choices kept, nothing added" "$(config)" "$before_config"
  is "eight permissions" "$(totals)" 8/26
  # Function bodies and read policies are replaced, under the names that drift checks.
  same() { grep -v '^policy ' | sed 's/ body_md5=.*//' | sort; }
  is "no Stock object went away" "$(comm -23 <(same <<<"$before_catalog") <(catalog | same))" ""
fi
say "PASS resumed: all applied once, in both ledgers, verified, no drift, customer data and choices kept ($(totals))"

after="$(everything)"
S new install || fail "repeat: $(cat "$work/log")"
is "a repeated install" "$(everything)" "$after"
say "PASS repeated install changes nothing"

# An administrator changes who manages products (standalone); a registration
# refresh and another install restore nothing.
q -o /dev/null <<'SQL'
DELETE FROM public.role_permissions rp USING public.permissions p WHERE rp.permission_id = p.id AND p.app = 'stock' AND p.resource = 'products';
INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT '00000000-0000-4000-8000-000000000006', id, true
  FROM public.permissions WHERE app = 'stock' AND resource = 'products';
SQL
own="$(config)"
printf '\n-- a later revision of the registration\n' >> "$work/new/supabase/module/register.sql"
S new install || fail "refresh: $(cat "$work/log")"
S new verify || fail "after the refresh: $(cat "$work/log")"
is "choices after a registration refresh" "$(config)" "$own"
say "PASS registration refresh: removed grants stay removed"

# The permission already existed: the upgrade adds no grant to it.
if [ "$src" = standalone ]; then
  phase2
  q -o /dev/null -c "INSERT INTO public.permissions (app, action, resource, display_name) VALUES ('stock', 'manage', 'products', 'Productos (propio)');
    INSERT INTO public.role_permissions (role_id, permission_id) SELECT r.id, p.id FROM public.roles r, public.permissions p
     WHERE r.name = 'quality_assurance' AND p.app = 'stock' AND p.resource = 'products'"
  own="$(config)"
  S new install || fail "with an existing permission: $(cat "$work/log")"
  is "grants of a permission that already existed" "$(config)" "$own"
  is "its name" "$(q -c "SELECT display_name FROM public.permissions WHERE app = 'stock' AND resource = 'products'")" "Productos (propio)"
  say "PASS a permission that already existed keeps its own grants and name"
fi

# In between: the first migration is in and in use, and the second one fails.
phase2
! S half install || fail "the failing second migration was accepted"
grep -q 'rolled back with its ledger records' "$work/log" || fail "the failure does not say what happened: $(cat "$work/log")"
is "the first one stays" "$(q -c "SELECT string_agg(version, ' ' ORDER BY version) FROM private.stock_schema_migrations WHERE kind = 'migration'")" 20261227000001
is "the catalog of the first one" "$(catalog)" "$(git show "$PHASE3:supabase/module/expected/catalog-$src.txt" | grep -vE 'discard_stock_product_preview|stock_product_admin_discard|stock_purge_product_previews|stock_product_changes_preview_idx')"
history || fail "in between, the new release's history check does not pass"
! q -f supabase/module/checks/verify.sql >/dev/null 2>&1 || fail "the new release's full check passed without its second migration"
S new status && grep -q '20261228000001' "$work/log" || fail "the pending step is not reported: $(cat "$work/log")"
boss="SET request.jwt.claims = '{\"sub\": \"00000000-0000-4000-8000-000000000001\", \"email\": \"super_admin@example.test\", \"role\": \"authenticated\"}'; SET ROLE authenticated;"
b() { q -c "$boss $1"; }
code() { b "$1" 2>&1 >/dev/null | sed -n 's/^DETAIL:.*"code": "\([a-z_]*\)".*/\1/p'; }
imports() { rows private.stock_product_requests; rows private.stock_product_changes; }
if [ "$src" = standalone ]; then
  review() { b "SELECT (p ->> 'preview_id') || '|' || (p ->> 'digest') FROM public.preview_stock_product_batch('[{\"sku\": \"$1\", \"name\": \"\", \"barcode\": null, \"active\": true}]') p"; }
  confirm() { echo "SELECT public.confirm_stock_product_batch('$2', '${1%|*}', '${1#*|}')"; }
  done_="$(review UP-1)"; request=90000000-0000-4000-8000-000000000001
  receipt="$(b "$(confirm "$done_" $request)")"
  open="$(review UP-2)"; expired="$(review UP-3)"
  q -c "UPDATE private.stock_product_previews SET created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour' WHERE id = '${expired%|*}';
    DELETE FROM public.role_permissions rp USING public.permissions p, public.roles r WHERE rp.permission_id = p.id AND r.id = rp.role_id AND p.app = 'stock' AND p.resource = 'products' AND r.name = 'admin'"
  before_imports="$(imports; rows private.stock_product_previews)"
fi
before_business="$(business)"; before_config="$(config)"
say "PASS stopped in between: the first migration is in, whole and in use; the second left nothing"

S new install || fail "resuming in between: $(cat "$work/log")"
grep -q '3 pending migration(s) applied' "$work/log" || fail "the second migration and the one behind it were not applied"
complete "after the second migration"
is "customer data after the second migration" "$(business)" "$before_business"
is "own choices after the second migration" "$(config)" "$before_config"
if [ "$src" = standalone ]; then
  is "imports, their answers and the reviews" "$(imports; rows private.stock_product_previews)" "$before_imports"
  is "an earlier import still has its answer" "$(b "$(confirm "$done_" $request)")" "$receipt"
  is "cancelling an earlier import" "$(b "SELECT (d ->> 'result') || ' ' || (d ->> 'request_id') || ' ' || (d ->> 'answer') FROM public.discard_stock_product_preview('${done_%|*}') d")" "confirmed $request $receipt"
  is "a review from before the upgrade is made again" "$(code "$(confirm "$open" 90000000-0000-4000-8000-000000000002)")" preview_stale
  is "or cancelled" "$(b "SELECT public.discard_stock_product_preview('${open%|*}') ->> 'result'")" discarded
  is "and then nobody confirms it" "$(code "$(confirm "$open" 90000000-0000-4000-8000-000000000002)")" preview_unavailable
  is "the cleanup takes the expired and the cancelled one" "$(q -c "SELECT private.stock_purge_product_previews()")" 2
  is "imports and their answers after the cleanup" "$(imports)" "$(head -2 <<<"$before_imports")"
else
  is "refused in this product source" "$(code "SELECT public.discard_stock_product_preview(gen_random_uuid())")" unsupported
fi
after="$(everything)"
S new install || fail "repeat: $(cat "$work/log")"
is "a repeated install" "$(everything)" "$after"
say "PASS resumed in between: the rest applied, no drift, and what was in use goes on"

bash tests/standalone/env.sh rebuild "$customer" > "$work/log" 2>&1 || { cat "$work/log" >&2; fail "the final rebuild failed"; }
say "rebuilt clean with this checkout"

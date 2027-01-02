#!/usr/bin/env bash
# Path B rollback check: on the Rhino replay (tests/stack, loaded by
# tests/db/run.sh --load), runs the documented undo of each migration since the
# product interface, newest first, inside a transaction that is rolled back,
# and compares the Stock catalog after each with the one from before it. The
# undo is the one in the migration's header, or the file that the header names:
#   20261228000002_stock_inventory_view_permission.sql  fixtures/catalog-rhino-before-20261228000002.txt
#     the replay through 20261228000001 (237 facts); docs/platform/undo/20261228000002.sql
#   20261228000001_stock_product_preview_discard.sql  fixtures/catalog-rhino-before-20261228000001.txt
#     the replay through 20261227000001 (235 facts)
#   20261227000001_stock_product_admin.sql      fixtures/catalog-rhino-before-20261227000001.txt
#     the replay through 20261220000001 (218 facts, as in production since 2026-12-20)
#   20261220000001_stock_product_interface.sql  fixtures/catalog-rhino-before-20261220000001.txt
#     the replay through 20261219000002, identical to production's catalog
#     read (read-only) on 2026-12-19
# Changes nothing.
set -euo pipefail
export LC_ALL=C
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# The Rhino replay: tests/stack, or tests/standalone/legacy with STOCK_STACK_DIR.
replay_dir="${STOCK_STACK_DIR:-tests/stack}"
case "$replay_dir" in tests/stack|tests/standalone/legacy) ;; *) replay_dir=tests/stack ;; esac
replay_port="$(awk '$0=="[db]"{f=1;next} /^\[/{f=0} f && $1=="port"{print $3; exit}' "$replay_dir/supabase/config.toml")"
DB="postgresql://postgres:postgres@127.0.0.1:$replay_port/postgres"
out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT

extract() { # the CREATE FUNCTION public.<name>( ... $$; block of a migration
  awk -v name="$2" 'index($0, "FUNCTION public." name "(") && /^CREATE/ {f=1} f {print} f && /^\$\$;$/ {exit}' "$1" \
    | sed 's/^CREATE FUNCTION/CREATE OR REPLACE FUNCTION/'
}
# The DROP lines of the undo in a migration's own header.
drops() { # drops <file> <how many>
  local lines; lines="$(sed -n 's/^--   \(DROP FUNCTION .*;\)$/\1/p' "supabase/migrations/$1")"
  [ "$(grep -c . <<<"$lines")" = "$2" ] || { echo "[pathb-undo] FAIL: expected $2 DROP line(s) of the undo in the header of $1" >&2; return 1; }
  echo "$lines"
}
view_undo=docs/platform/undo/20261228000002.sql
grep -qF -- "$view_undo" supabase/migrations/20261228000002_stock_inventory_view_permission.sql \
  || { echo "[pathb-undo] FAIL: the header of 20261228000002 does not name $view_undo" >&2; exit 1; }
[ "$(grep -cE '^(BEGIN|COMMIT);$' "$view_undo")" = 2 ] || { echo "[pathb-undo] FAIL: $view_undo is not one transaction" >&2; exit 1; }
undo_discard="$(drops 20261228000001_stock_product_preview_discard.sql 1)"
undo_admin="$(drops 20261227000001_stock_product_admin.sql 10)"
{
  echo 'BEGIN;'
  echo '\o /dev/null'
  grep -vE '^(BEGIN|COMMIT);$' docs/platform/undo/20270102000001.sql
  grep -vE '^(BEGIN|COMMIT);$' "$view_undo"
  echo '\o'
  cat supabase/module/checks/catalog.sql
  echo "\\echo ---"
  echo "$undo_discard"
  cat supabase/module/checks/catalog.sql
  echo "\\echo ---"
  echo "$undo_admin"
  cat supabase/module/checks/catalog.sql
  echo "\\echo ---"
  echo '\o /dev/null'
  extract supabase/migrations/20261212000003_stock_pieces.sql print_stock_labels
  extract supabase/migrations/20261217000001_move_pieces.sql correct_stock_piece_product
  cat <<'SQL'
DROP FUNCTION public.search_stock_products(text, integer);
DROP FUNCTION private.stock_product_search(text, integer);
DROP FUNCTION private.stock_product(uuid);
DROP FUNCTION private.stock_like_prefix(text);
DROP FUNCTION private.stock_check_product_reader();
SQL
  echo '\o'
  cat supabase/module/checks/catalog.sql
  echo 'ROLLBACK;'
} | PGOPTIONS='-c client_min_messages=warning' psql "$DB" -X -q -At -v ON_ERROR_STOP=1 -v scope=stock > "$out/all.txt"
part() { awk -v n="$1" '$0 == "---" { i++; next } i == n' "$out/all.txt" > "$out/after-$2.txt"; }
part 0 20261228000002; part 1 20261228000001; part 2 20261227000001; part 3 20261220000001
for v in 20261228000002 20261228000001 20261227000001 20261220000001; do
  diff -u "tests/standalone/fixtures/catalog-rhino-before-$v.txt" "$out/after-$v.txt"
  echo "[pathb-undo] PASS: the documented undo gives back the catalog from before $v ($(wc -l < "$out/after-$v.txt" | tr -d ' ') facts); rolled back"
done

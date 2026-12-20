#!/usr/bin/env bash
# Path B rollback check: on the Rhino replay (tests/stack, loaded by
# tests/db/run.sh --load), runs the undo written in the header of
# supabase/migrations/20261220000001_stock_product_interface.sql inside a
# transaction that is rolled back, and compares the Stock catalog with
# tests/standalone/fixtures/catalog-rhino-before-20261220000001.txt: the
# replay through 20261219000002, identical to production's catalog read
# (read-only) on 2026-12-19. Changes nothing.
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
{
  echo 'BEGIN;'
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
} | PGOPTIONS='-c client_min_messages=warning' psql "$DB" -X -q -At -v ON_ERROR_STOP=1 -v scope=stock > "$out/after.txt"
diff -u tests/standalone/fixtures/catalog-rhino-before-20261220000001.txt "$out/after.txt"
echo "[pathb-undo] PASS: the documented undo gives back the catalog from before 20261220000001 ($(wc -l < "$out/after.txt" | tr -d ' ') facts); rolled back"

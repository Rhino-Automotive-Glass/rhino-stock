#!/usr/bin/env bash
# Phase 1B schema checks across installations (all local, all disposable):
#
#   1. equivalence  the Rhino replay (tests/stack: Rhino schema copy + every
#                   migration, as tests/db/run.sh loads it) and a module
#                   installation with the Rhino product source (customer A)
#                   have the same Stock catalog, apart from
#                   tests/standalone/equivalence-allowlist.txt
#   2. drift        customers A and B match supabase/module/expected/
#   3. determinism  rebuilding customer B twice gives the same whole-database
#                   catalog (every schema: Access + Stock), and a clean
#                   installation every time
#
# DESTRUCTIVE for the three local test databases only (each is rebuilt).
set -euo pipefail
export LC_ALL=C
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

say() { echo "[equivalence] $*"; }
die() { echo "[equivalence] FAIL: $*" >&2; exit 1; }
catalog() { PGOPTIONS='-c client_min_messages=warning' psql "$1" -X -q -At -v ON_ERROR_STOP=1 -v scope="$2" -f supabase/module/checks/catalog.sql; }
env_db() { bash tests/standalone/env.sh urls "$1" | sed -n 's/^DB_URL="\(.*\)"$/\1/p'; }
# Only the interesting lines of a command that must succeed; all of it when it fails.
quiet() {
  local log
  log="$("$@" 2>&1)" || { echo "$log" >&2; die "$* failed"; }
  grep -E '^\[(stock-db|env:[a-z-]+)\] ' <<<"$log" | grep -v 'resetting\|installing Access' || true
}
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

say "loading the Rhino replay (tests/db/run.sh --load, ${STOCK_STACK_DIR:-tests/stack})"
bash tests/db/run.sh --load >/dev/null 2>&1 || die "tests/db/run.sh --load failed; run it alone to see why"
# The Rhino replay: tests/stack, or tests/standalone/legacy with STOCK_STACK_DIR.
replay_dir="${STOCK_STACK_DIR:-tests/stack}"
case "$replay_dir" in tests/stack|tests/standalone/legacy) ;; *) replay_dir=tests/stack ;; esac
replay_port="$(awk '$0=="[db]"{f=1;next} /^\[/{f=0} f && $1=="port"{print $3; exit}' "$replay_dir/supabase/config.toml")"
replay="postgresql://postgres:postgres@127.0.0.1:$replay_port/postgres"

for c in customer-a customer-b; do
  bash tests/standalone/env.sh start "$c" >/dev/null 2>&1
  quiet bash tests/standalone/env.sh rebuild "$c"
done
db_a="$(env_db customer-a)"
db_b="$(env_db customer-b)"

# 1. Equivalence with the Rhino replay.
catalog "$replay" stock > "$out/replay.txt"
catalog "$db_a" stock > "$out/a.txt"
{ diff "$out/replay.txt" "$out/a.txt" || true; } | grep -E '^[<>] ' > "$out/diff.txt" || true
[ -s "$out/replay.txt" ] && [ -s "$out/a.txt" ] || die "empty catalog"
grep -vE '^(#|$)' tests/standalone/equivalence-allowlist.txt > "$out/allow.txt"
if grep -vEf "$out/allow.txt" "$out/diff.txt" > "$out/unexpected.txt"; then
  cat "$out/unexpected.txt" >&2
  die "the module installation and the Rhino replay differ beyond the allowlist (< replay, > module)"
fi
say "PASS equivalence: $(wc -l < "$out/replay.txt" | tr -d ' ') replay facts, $(wc -l < "$out/diff.txt" | tr -d ' ') allowed differences"

# 2. No drift from the expected catalogs.
DB_URL="$db_a" bash scripts/stock-db.sh drift
DB_URL="$db_b" bash scripts/stock-db.sh drift
say "PASS drift: customers A and B match supabase/module/expected/"

# 3. Determinism: two rebuilds, same database.
catalog "$db_b" all > "$out/b1.txt"
quiet bash tests/standalone/env.sh rebuild customer-b
catalog "$db_b" all > "$out/b2.txt"
diff -u "$out/b1.txt" "$out/b2.txt" || die "two rebuilds of customer B differ"
say "PASS determinism: two rebuilds give the same $(wc -l < "$out/b1.txt" | tr -d ' ')-fact catalog (sha256 $(shasum -a 256 "$out/b1.txt" | cut -c1-16)), clean each time"

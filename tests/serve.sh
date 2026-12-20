#!/usr/bin/env bash
# The app on http://localhost:3100, wired to a local test database. Variables
# set here win over .env.local, which points at production.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# STOCK_STACK_DIR picks another local test project: tests/standalone/env.sh
# sets it to a Phase 1B customer environment. Default: the Rhino replay.
stack="${STOCK_STACK_DIR:-tests/stack}"
case "$stack" in
  tests/stack|tests/standalone/legacy|tests/standalone/customer-a|tests/standalone/customer-b) ;;
  *) echo "[test-app] ERROR: unknown test stack '$stack'." >&2; exit 1 ;;
esac
env="$(cd "$stack" && supabase status -o env 2>/dev/null)" || {
  echo "[test-app] ERROR: the local database of $stack is not running. Run tests/db/run.sh (or tests/standalone/env.sh) first." >&2
  exit 1
}
value() { sed -n "s/^$1=\"\(.*\)\"$/\1/p" <<<"$env"; }

NEXT_PUBLIC_SUPABASE_URL="$(value API_URL)"
NEXT_PUBLIC_SUPABASE_ANON_KEY="$(value ANON_KEY)"
case "$NEXT_PUBLIC_SUPABASE_URL" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *)
    echo "[test-app] ERROR: refusing a Supabase URL that is not local." >&2
    exit 1
    ;;
esac

export NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_TELEMETRY_DISABLED=1
node scripts/copy-wasm.mjs
exec node_modules/.bin/next dev -p 3100

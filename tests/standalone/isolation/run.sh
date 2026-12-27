#!/usr/bin/env bash
# Two-customer isolation, with real sign-ins, real API requests and a browser,
# both apps running at the same time from this checkout.
#
#   bash tests/standalone/isolation/run.sh
#
# DESTRUCTIVE for the two Phase 1B test databases only (customer A and B are
# rebuilt with the test fixture). Customer A's app runs on :3201 and B's on
# :3202, side by side, each with its own settings and build directory
# (.stock-test/<customer>-<port>). A network guard in both app servers and in
# the tests refuses and records any connection that leaves this computer.
# Never touches production: every address comes from a local `supabase status`
# and must be 127.0.0.1.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$root"

say() { echo "[isolation] $*"; }
out="$(mktemp -d)"
export STOCK_NET_GUARD_LOG="$out/network.log"
: > "$STOCK_NET_GUARD_LOG"
guard="--import $root/tests/standalone/isolation/net-guard.mjs"
servers=()
stop_servers() {
  local pid
  for pid in ${servers[@]+"${servers[@]}"}; do kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; done
  servers=()
}
trap 'stop_servers; rm -rf "$out"' EXIT

for port in 3201 3202; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "[isolation] ERROR: something already listens on :$port; stop it first." >&2
    exit 1
  fi
done

for c in a b; do
  bash tests/standalone/env.sh start "customer-$c" >/dev/null 2>&1
  bash tests/standalone/env.sh load "customer-$c" > "$out/load-$c.log" 2>&1 \
    || { cat "$out/load-$c.log" >&2; echo "[isolation] ERROR: customer $c could not be built" >&2; exit 1; }
  grep '^\[env' "$out/load-$c.log" | grep -v 'resetting\|installing Access' || true
done
db() { bash tests/standalone/env.sh urls "customer-$1" | sed -n 's/^DB_URL="\(.*\)"$/\1/p'; }
psql "$(db a)" -X -q -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.product_codes (product_code_data, description_data, status) VALUES ('{\"generated\": \"A-ONLY-1\"}', '{\"generated\": \"Solo en A\"}', 'active');
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT u.id, p.id, false FROM auth.users u, public.permissions p
  WHERE u.email = 'admin@example.test' AND p.app = 'stock' AND p.action = 'print' AND p.resource = 'labels';"
psql "$(db b)" -X -q -v ON_ERROR_STOP=1 -o /dev/null -c "SELECT private.stock_put_product('B-ONLY-1', 'Solo en B');"
say "customers loaded: same users, products, racks; A-ONLY-1 only in A, B-ONLY-1 only in B; A's admin denied printing"

start_app() { # start_app <a|b>
  STOCK_STACK_DIR="tests/standalone/customer-$1" NODE_OPTIONS="$guard" bash tests/serve.sh > "$out/app-$1.log" 2>&1 &
  servers+=("$!")
}
wait_app() { # wait_app <a|b> <port> <pid>
  for _ in $(seq 120); do
    curl -fs -o /dev/null "http://localhost:$2/login" && return 0
    kill -0 "$3" 2>/dev/null || { cat "$out/app-$1.log" >&2; exit 1; }
    sleep 1
  done
  cat "$out/app-$1.log" >&2; exit 1
}
start_app a
start_app b
wait_app a 3201 "${servers[0]}"
wait_app b 3202 "${servers[1]}"
say "both apps running: customer A on :3201, customer B on :3202"
ISOLATION_PHASE=both NODE_OPTIONS="$guard" node --test --test-concurrency=1 tests/standalone/isolation/isolation.test.ts \
  || { tail -n 40 "$out/app-a.log" "$out/app-b.log" >&2; exit 1; }
STOCK_STACK_DIR=tests/standalone/customer-a NODE_OPTIONS="$guard" \
  node_modules/.bin/playwright test -c tests/standalone/isolation/playwright.config.ts \
  || { tail -n 40 "$out/app-a.log" "$out/app-b.log" >&2; exit 1; }
stop_servers
# The final phase reads the build output: nothing may still be writing it.
for port in 3201 3202; do
  for _ in $(seq 20); do lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1 || continue 2; sleep 0.5; done
  echo "[isolation] ERROR: the app on :$port did not stop" >&2
  exit 1
done
ISOLATION_PHASE=final NODE_OPTIONS="$guard" node --test tests/standalone/isolation/isolation.test.ts

processes="$(grep -c 'guard active' "$STOCK_NET_GUARD_LOG" || true)"
# The only outside address tolerated, and still refused: the Next.js dev
# server's npm version check (node_modules/next/dist/docs/messages/
# version-staleness.md). The framework, not Stock code.
known='blocked registry\.npmjs\.org:443$'
if grep blocked "$STOCK_NET_GUARD_LOG" | grep -vqE "$known"; then
  grep blocked "$STOCK_NET_GUARD_LOG" | grep -vE "$known" | sort | uniq -c >&2
  echo "[isolation] FAIL: a connection tried to leave this computer (refused, listed above)" >&2
  exit 1
fi
framework="$(grep -cE "$known" "$STOCK_NET_GUARD_LOG" || true)"
say "PASS: nothing reached outside this computer ($processes Node.js processes guarded; $framework Next.js dev version check(s) to registry.npmjs.org refused, nothing else attempted)"

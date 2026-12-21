#!/usr/bin/env bash
# Two-customer isolation, with real sign-ins and real API requests.
#
#   bash tests/standalone/isolation/run.sh
#
# DESTRUCTIVE for the two Phase 1B test databases only (customer A and B are
# rebuilt with the test fixture). The app runs on :3100 wired to one customer
# at a time; a network guard in the app server and in the test refuses and
# records any connection that leaves this computer. Never touches production:
# every address comes from a local `supabase status` and must be 127.0.0.1.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$root"

say() { echo "[isolation] $*"; }
out="$(mktemp -d)"
export STOCK_NET_GUARD_LOG="$out/network.log"
: > "$STOCK_NET_GUARD_LOG"
guard="--import $root/tests/standalone/isolation/net-guard.mjs"
server=
stop_server() {
  if [ -n "$server" ]; then kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; server=; fi
}
trap 'stop_server; rm -rf "$out"' EXIT

if curl -fs -o /dev/null http://localhost:3100/login; then
  echo "[isolation] ERROR: something already answers on :3100; stop it first." >&2
  exit 1
fi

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

phase() { # phase <a|b>
  say "app on :3100 wired to customer $(echo "$1" | tr a-z A-Z)"
  STOCK_STACK_DIR="tests/standalone/customer-$1" NODE_OPTIONS="$guard" bash tests/serve.sh > "$out/app-$1.log" 2>&1 &
  server=$!
  for _ in $(seq 90); do
    curl -fs -o /dev/null http://localhost:3100/login && break
    kill -0 "$server" 2>/dev/null || { cat "$out/app-$1.log" >&2; exit 1; }
    sleep 1
  done
  ISOLATION_PHASE="$1" NODE_OPTIONS="$guard" node --test --test-concurrency=1 tests/standalone/isolation/isolation.test.ts \
    || { tail -n 40 "$out/app-$1.log" >&2; exit 1; }
  stop_server
}
phase a
phase b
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

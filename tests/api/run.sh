#!/usr/bin/env bash
# API tests: real app, real (local) database. See tests/db/run.sh for what it needs.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

# A Rhino replay (tests/stack, or tests/standalone/legacy) is loaded here; a
# Phase 1B customer environment is loaded by tests/standalone/env.sh.
case "${STOCK_STACK_DIR:-tests/stack}" in
  tests/stack|tests/standalone/legacy) bash tests/db/run.sh --load ;;
esac

log="$(mktemp)"
bash tests/serve.sh >"$log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true; wait $server 2>/dev/null || true; rm -f "$log"' EXIT

for _ in $(seq 60); do
  curl -fs -o /dev/null http://localhost:3100/login && break
  if ! kill -0 $server 2>/dev/null; then
    cat "$log" >&2
    exit 1
  fi
  sleep 1
done

node --test --test-concurrency=1 'tests/api/*.test.ts' || { tail -n 40 "$log" >&2; exit 1; }

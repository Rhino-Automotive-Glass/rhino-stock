#!/usr/bin/env bash
# API tests: real app, real (local) database. See tests/db/run.sh for what it needs.
#
#   bash tests/api/run.sh                         Rhino replay (tests/stack): loads it, then every *.test.ts
#   STOCK_STACK_DIR=tests/standalone/legacy ...   the legacy replay, likewise
#   STOCK_STACK_DIR=tests/standalone/customer-a   a customer environment, loaded by tests/standalone/env.sh
#   STOCK_TEST_TARGET=/abs/target.json ...        a verified pre-provisioned target: never loaded,
#                                                 only the read-only *.readonly.test.ts
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

die() { echo "[api] ERROR: $*" >&2; exit 1; }

# The instance first: an unusable configuration or a refused target stops
# here, before any database is loaded, any app starts or any test runs.
mode="$(node tests/app/cli.ts mode)" || die "no usable test configuration (above)."
origin="$(node tests/app/cli.ts origin)"

if [ "$mode" = target ]; then
  tests=('tests/api/*.readonly.test.ts')
else
  tests=('tests/api/*.test.ts')
  # A Rhino replay is loaded here; a customer environment by tests/standalone/env.sh.
  case "${STOCK_STACK_DIR:-tests/stack}" in
    tests/stack|tests/standalone/legacy) bash tests/db/run.sh --load ;;
  esac
fi

log="$(mktemp)"
bash tests/serve.sh >"$log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true; wait $server 2>/dev/null || true; rm -f "$log"' EXIT

for _ in $(seq 90); do
  if ! kill -0 $server 2>/dev/null; then
    cat "$log" >&2
    exit 1
  fi
  curl -fs -o /dev/null "$origin/login" && break
  sleep 1
done
curl -fs -o /dev/null "$origin/login" || { cat "$log" >&2; die "the app did not start on $origin"; }

node --test --test-concurrency=1 "${tests[@]}" || { tail -n 40 "$log" >&2; exit 1; }

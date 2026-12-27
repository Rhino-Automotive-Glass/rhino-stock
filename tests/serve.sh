#!/usr/bin/env bash
# The app for the tests, wired to a local test database, on its own origin
# and build directory:
#
#   bash tests/serve.sh                                    Rhino replay (tests/stack), http://localhost:3100
#   STOCK_STACK_DIR=tests/standalone/customer-a bash tests/serve.sh   customer A, http://localhost:3201
#   STOCK_STACK_DIR=tests/standalone/customer-b bash tests/serve.sh   customer B, http://localhost:3202
#   STOCK_TEST_TARGET=/abs/target.json bash tests/serve.sh            a verified pre-provisioned target
#   STOCK_TEST_APP_ORIGIN=http://localhost:<port>                     another port
#
# What it is built with comes from tests/app/instance.ts: the installation's
# NEXT_PUBLIC_* settings (customer ID, origins, cookie mode, branding) and the
# local stack's URL and anon key, never an application .env file: Next.js runs
# with NODE_ENV=test, which skips .env.local (it points at production), and
# this refuses the env files that mode would still read. A target is verified
# before the app starts. It only serves: it never loads or resets a database.
#
# Each instance builds into .stock-test/<customer>-<port>/ (git-ignored), so A
# and B can run at the same time from one checkout without sharing build
# output or caches. It binds to 127.0.0.1 only, and refuses to start when
# anything already listens on its port: an unknown server may be using
# production.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

die() { echo "[test-app] ERROR: $*" >&2; exit 1; }

for file in .env .env.test .env.test.local; do
  [ ! -e "$file" ] || die "$file exists: the test app never reads an application env file. Move it away."
done

exports="$(node tests/app/cli.ts server-env)" || die "no usable test configuration (above)."
eval "$exports"

if lsof -nP -iTCP:"$STOCK_TEST_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  die "something already listens on port $STOCK_TEST_PORT. Not reusing it; stop it first."
fi

instance_dir=".stock-test/$STOCK_TEST_INSTANCE"
mkdir -p "$instance_dir"
# Next.js adds the build directory's type paths to the tsconfig it uses: this
# one (next.config.ts points there), never the tracked tsconfig.json.
cat > "$instance_dir/tsconfig.json" <<'JSON'
{
  "extends": "../../tsconfig.json",
  "include": ["../../next-env.d.ts", "../../**/*.ts", "../../**/*.tsx", "../../**/*.mts"],
  "exclude": ["../../node_modules", "../../.stock-test"]
}
JSON

# next-env.d.ts (git-ignored) is rewritten by Next.js to name this build
# directory; point it back at .next when this instance stops.
restore_next_env() {
  if [ -f next-env.d.ts ] && grep -q "$instance_dir/" next-env.d.ts; then
    sed -i.bak "s#\./$instance_dir/next/#./.next/#g" next-env.d.ts && rm -f next-env.d.ts.bak
  fi
}
server=
stop() {
  if [ -n "$server" ]; then kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; fi
  restore_next_env
}
trap stop EXIT
trap 'exit 143' TERM INT

echo "[test-app] $(node tests/app/cli.ts describe)"
node scripts/copy-wasm.mjs
NODE_ENV=test NEXT_TELEMETRY_DISABLED=1 node_modules/.bin/next dev -H 127.0.0.1 -p "$STOCK_TEST_PORT" &
server=$!
wait "$server"

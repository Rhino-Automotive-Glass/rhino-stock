#!/usr/bin/env bash
# The read-only suites against a pre-provisioned, disposable local target:
#
#   STOCK_TEST_TARGET=/abs/path/target.json npm run test:target [-- api|e2e]
#
# The target file names the installation (customer ID, app and Access origins
# on localhost, product source), its Supabase workdir and the owner record of
# whoever provisioned it (tests/app/target.ts; format in
# docs/platform/phase-2b-handoff.md). Before the app starts or any test runs,
# its ownership and identity are verified read-only; a missing, incomplete,
# remote or mismatched target stops here with exit status 2.
#
# Never loads, resets, reseeds or truncates the target: only
# tests/api/*.readonly.test.ts and tests/e2e/*.readonly.spec.ts run, and
# tests/api/fixtures.ts (the destructive helpers) refuses to load. Signing in
# writes Supabase Auth sessions, as any sign-in does; Stock's data is
# fingerprinted before and after.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

die() { echo "[target] ERROR: $*" >&2; exit 2; }

[ -n "${STOCK_TEST_TARGET:-}" ] || die "set STOCK_TEST_TARGET to the absolute path of a target file"
[ -z "${STOCK_STACK_DIR:-}" ] || die "STOCK_STACK_DIR is for this repository's own stacks; unset it"
[ -z "${STOCK_TEST_APP_ORIGIN:-}" ] || die "a target names its own app origin; unset STOCK_TEST_APP_ORIGIN"

summary="$(node tests/app/cli.ts describe)" || die "target refused (above). Nothing was started or changed."
[ "$(node tests/app/cli.ts mode)" = target ] || die "not a target"
echo "[target] verified: $summary"

what="${1:-all}"
case "$what" in api|e2e|all) ;; *) die "usage: npm run test:target [-- api|e2e]" ;; esac
if [ "$what" != e2e ]; then bash tests/api/run.sh; fi
if [ "$what" != api ]; then node_modules/.bin/playwright test; fi

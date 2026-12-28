#!/usr/bin/env bash
# Migration-integrity regression tests for the Stock module installer
# (Phase 1B remediation): 35 numbered cases, from the independent review's
# findings (a missing ledger record and a changed product-source file that
# went unnoticed) to recovery and idempotency.
#
#   bash tests/standalone/integrity.sh [all|customer-a|customer-b] [--against <git-rev>]
#
# all (default) runs customer B (standalone products), then customer A
# (Rhino-compatible products over the synthetic product_codes).
#
# DESTRUCTIVE for that customer's local test database only: it is rebuilt
# many times and left as a clean installation. Every file change happens in a
# scratch copy of scripts/ and supabase/ (tree), never in this checkout.
# Damage to a ledger is committed only in that disposable database and
# undone after each case.
#
# --against <rev> takes scripts/stock-db.sh, supabase/module/checks/verify.sql
# and supabase/module/module.json from that git revision, to show which cases
# an older implementation fails.
set -uo pipefail
export LC_ALL=C

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
die() { echo "[integrity] ERROR: $*" >&2; exit 2; }

customer=all against=""
while [ $# -gt 0 ]; do
  case "$1" in
    customer-a|customer-b|all) customer="$1" ;;
    --against) against="${2:-}"; [ -n "$against" ] || die "--against needs a git revision"; shift ;;
    *) die "unknown argument $1" ;;
  esac
  shift
done
if [ "$customer" = all ]; then
  status=0
  for c in customer-b customer-a; do
    bash "${BASH_SOURCE[0]}" "$c" ${against:+--against "$against"} || status=1
  done
  exit $status
fi

case "$customer" in
  customer-a) src=rhino other=standalone app=3201 ;;
  customer-b) src=standalone other=rhino app=3202 ;;
esac
cutoff=20261220000001
# This checkout's own project, whatever its ports: env.sh refuses any other address.
bash tests/standalone/env.sh start "$customer" >/dev/null 2>&1 || die "$customer could not be started"
DB_URL="$(bash tests/standalone/env.sh urls "$customer" | sed -n 's/^DB_URL="\(.*\)"$/\1/p')"
[ -n "$DB_URL" ] || die "$customer has no local database"
export DB_URL
export STOCK_PRODUCT_SOURCE="$src" STOCK_APP_URL="http://localhost:$app"
say() { echo "[integrity:$customer] $*"; }

work="$(mktemp -d "${TMPDIR:-/tmp}/stock-integrity.XXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/pristine/scripts" "$work/pristine/supabase" "$work/logs" "$work/snap"
cp scripts/stock-db.sh "$work/pristine/scripts/"
cp -R supabase/module supabase/migrations "$work/pristine/supabase/"
if [ -n "$against" ]; then
  for f in scripts/stock-db.sh supabase/module/checks/verify.sql supabase/module/module.json; do
    git show "$against:$f" > "$work/pristine/$f" || die "cannot read $f at $against"
  done
  say "testing the implementation at $(git rev-parse --short "$against")"
fi
tree="$work/tree"
reset_tree() { rm -rf "$tree"; cp -R "$work/pristine" "$tree"; }
S() { bash "$tree/scripts/stock-db.sh" "$@"; }
q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
has_platform() { [ "$(q -c "SELECT to_regclass('private.platform_migrations') IS NOT NULL")" = t ]; }

# Everything an installer or a check could change: both ledgers, the module
# state, Access's application, permission and grant rows (with timestamps),
# and the whole database catalog.
fp() {
  local rows="SELECT 'ledger ' || row_to_json(x)::text FROM private.stock_schema_migrations x
    UNION ALL SELECT 'state ' || row_to_json(x)::text FROM private.stock_module_state x
    UNION ALL SELECT 'app ' || row_to_json(x)::text FROM public.connected_apps x
    UNION ALL SELECT 'permission ' || row_to_json(x)::text FROM public.permissions x
    UNION ALL SELECT 'grant ' || row_to_json(x)::text FROM public.role_permissions x
    UNION ALL SELECT 'override ' || row_to_json(x)::text FROM public.user_permissions x"
  has_platform && rows="$rows UNION ALL SELECT 'shared ' || row_to_json(x)::text FROM private.platform_migrations x"
  { q -c "SELECT string_agg(l, E'\n' ORDER BY l) FROM ($rows) t(l)"
    q -v scope=all -f "$work/pristine/supabase/module/checks/catalog.sql"; } | shasum -a 256 | cut -c1-16
}

# A clean installation built by the installer under test; its ledgers are
# saved so that a case that damages them can be undone exactly.
fresh() {
  STOCK_INSTALLER="$tree/scripts/stock-db.sh" bash tests/standalone/env.sh rebuild "$customer" > "$work/logs/fresh.log" 2>&1 \
    || { tail -20 "$work/logs/fresh.log"; die "could not build a clean installation"; }
  q -c "\\copy private.stock_schema_migrations TO '$work/snap/ledger.csv' CSV"
  q -c "\\copy private.stock_module_state TO '$work/snap/state.csv' CSV"
  q -c "\\copy (SELECT * FROM private.platform_migrations WHERE module <> 'access') TO '$work/snap/shared.csv' CSV"
  F0="$(fp)"
}
# Undo committed ledger damage (Access's own rows are never touched).
restore() {
  { echo "DELETE FROM private.stock_schema_migrations;"
    echo "\\copy private.stock_schema_migrations FROM '$work/snap/ledger.csv' CSV"
    echo "DELETE FROM private.stock_module_state;"
    echo "\\copy private.stock_module_state FROM '$work/snap/state.csv' CSV"
    echo "DELETE FROM private.platform_migrations WHERE module <> 'access';"
    echo "\\copy private.platform_migrations FROM '$work/snap/shared.csv' CSV"
  } | q -1 -o /dev/null -f -
}

# Assertions. Each sets $why and returns 1 on failure.
why="" out=""
run() { out="$("$@" 2>&1)"; local rc=$?; printf '$ %s\n%s\n[exit %s]\n' "$*" "$out" "$rc"; return $rc; }
expect_ok() { local what="$1"; shift
  run "$@" || { why="$what: expected success, got: $(grep -m2 -iE 'error|detail|fail' <<<"$out" | tr '\n' ' ')"; return 1; }; }
expect_fail() { local what="$1" pattern="$2"; shift 2
  if run "$@"; then why="$what: accepted, but it must refuse"; return 1; fi
  grep -Eqi -- "$pattern" <<<"$out" || { why="$what: refused without naming /$pattern/: $(grep -m1 -iE 'error' <<<"$out")"; return 1; }; }
unchanged() { [ "$(fp)" = "$2" ] || { why="$1: the database changed"; return 1; }; }
mentions() { grep -Eqi -- "$2" <<<"$out" || { why="$1: output does not mention /$2/"; return 1; }; }
sql_is() { local got; got="$(q -c "$2")"; [ "$got" = "$3" ] || { why="$1: expected '$3', got '$got'"; return 1; }; }

# verify.sql exactly as the Phase 1C provisioner runs it (no filesystem), on
# damage made inside a transaction that is rolled back.
sql_verify_fails() { local pattern="$1" damage="$2" o
  if o="$( { echo 'BEGIN;'; echo "$damage;"; cat "$tree/supabase/module/checks/verify.sql"; echo 'ROLLBACK;'; } \
      | PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 2>&1)"; then
    why="verify.sql accepted: $damage"; return 1
  fi
  printf '$ verify.sql after: %s\n%s\n' "$damage" "$o"
  grep -Eqi -- "$pattern" <<<"$o" || { why="verify.sql refused without naming /$pattern/: $(grep -m1 ERROR <<<"$o")"; return 1; }
}
# Commit the damage, then: verify fails, install refuses and changes nothing,
# both naming the component; then undo it.
damaged() { local damage="$1" pattern="$2" before r=0
  q -c "$damage" >/dev/null || { why="could not apply: $damage"; return 1; }
  before="$(fp)"
  expect_fail "verify" "$pattern" S verify && expect_fail "install" "$pattern" S install \
    && unchanged "refused install" "$before" || r=1
  restore
  return $r
}
# A later migration in the scratch tree.
migration() { # migration <version> <sql>
  printf -- '-- Synthetic later migration (integrity test only).\nBEGIN;\n%s\nCOMMIT;\n' "$2" \
    > "$tree/supabase/migrations/${1}_stock_integrity_${1: -2}.sql"
}
marker() { echo "CREATE FUNCTION private.stock_integrity_$1() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS \$\$ SELECT 1 \$\$;
REVOKE ALL ON FUNCTION private.stock_integrity_$1() FROM PUBLIC, anon, authenticated, service_role;"; }
exists_fn() { q -c "SELECT to_regprocedure('private.stock_integrity_$1()') IS NOT NULL"; }
# A future register.sql adding a ninth permission, and the verify.sql of that
# same release (which expects it).
ninth_permission() {
  perl -0pi -e "s/(ARRAY\['super_admin', 'admin'\]\))(\n    \) AS perms)/\$1,\n      ('export', 'inventory', 'Export Inventory', 'Export inventory lists',\n        ARRAY['super_admin', 'admin'])\$2/" "$tree/supabase/module/register.sql"
  perl -0pi -e "s/'manage\.racks'\]\) k/'manage.racks', 'export.inventory']) k/; s/\('manage', 'racks'\)\);/('manage', 'racks'), ('export', 'inventory'));/" "$tree/supabase/module/checks/verify.sql"
  grep -q "'export', 'inventory', 'Export Inventory'" "$tree/supabase/module/register.sql" \
    && grep -q "'export.inventory'" "$tree/supabase/module/checks/verify.sql" || { why="could not prepare the ninth permission"; return 1; }
}
stock_rows() { q -c "SELECT string_agg(version || '|' || kind || '|' || name || '|' || sha256, ' ' ORDER BY version) FROM private.stock_schema_migrations"; }
shared_rows() { q -c "SELECT coalesce(string_agg(version || '|' || name || '|' || checksum, ' ' ORDER BY version), '') FROM private.platform_migrations WHERE module = 'stock'"; }
# What an administrator configured: grants of this release's Stock permissions and user overrides.
customer_config() { q -c "SELECT string_agg(x, ' ' ORDER BY x) FROM (
    SELECT 'grant:' || r.name || ':' || p.action || '.' || p.resource FROM public.role_permissions rp
      JOIN public.roles r ON r.id = rp.role_id JOIN public.permissions p ON p.id = rp.permission_id
     WHERE p.app = 'stock' AND p.action <> 'export'
    UNION ALL
    SELECT 'override:' || up.user_id || ':' || p.action || '.' || p.resource || ':' || up.granted
      FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id) t(x)"; }

# ---------------------------------------------------------------------------
# Migration integrity
c01() { local d="DELETE FROM private.stock_schema_migrations WHERE kind = 'baseline'"
  sql_verify_fails "$cutoff" "$d" && damaged "$d" "$cutoff"; }
c02() { local d="DELETE FROM private.stock_schema_migrations WHERE version = 'product-source'"
  sql_verify_fails 'product-source' "$d" && damaged "$d" 'product-source'; }
c03() { local d="DELETE FROM private.stock_schema_migrations WHERE version = 'registration'"
  sql_verify_fails 'registration' "$d" && damaged "$d" 'registration'; }
c04() { local d="DELETE FROM private.platform_migrations WHERE module = 'stock' AND version = '$cutoff'"
  sql_verify_fails "$cutoff" "$d" && damaged "$d" "$cutoff"; }
c05() { local d="DELETE FROM private.platform_migrations WHERE module = 'stock' AND version = 'product-source'"
  sql_verify_fails 'product-source' "$d" && damaged "$d" 'product-source'; }
c06() { local d="DELETE FROM private.platform_migrations WHERE module = 'stock' AND version = 'registration'"
  sql_verify_fails 'registration' "$d" && damaged "$d" 'registration'; }
c07() { local d="DELETE FROM private.stock_schema_migrations WHERE version = 'registration';
  DELETE FROM private.platform_migrations WHERE module = 'stock' AND version = 'registration'"
  sql_verify_fails 'registration' "$d" && damaged "$d" 'registration'; }
c08() {
  local a="INSERT INTO private.stock_schema_migrations (version, kind, name, sha256)
    VALUES ('20991231000009', 'migration', 'supabase/migrations/20991231000009_stock_ghost.sql', repeat('a', 64))"
  local b="INSERT INTO private.stock_schema_migrations (version, kind, name, sha256)
    VALUES ('product-source-2', 'product_source', 'supabase/module/products/$other.sql', repeat('b', 64));
    INSERT INTO private.platform_migrations (module, version, name, checksum)
    VALUES ('stock', 'product-source-2', '$other.sql', repeat('b', 64))"
  sql_verify_fails '20991231000009' "$a" && damaged "$a" '20991231000009' \
    && sql_verify_fails 'product-source-2' "$b" && damaged "$b" 'product-source-2'; }
c09() { local d="INSERT INTO private.platform_migrations (module, version, name, checksum)
    VALUES ('stock', '20991231000009', '20991231000009_stock_ghost.sql', repeat('a', 64))"
  sql_verify_fails '20991231000009' "$d" && damaged "$d" '20991231000009'; }
c10() {
  local a="UPDATE private.platform_migrations SET checksum = repeat('0', 64) WHERE module = 'stock' AND version = 'product-source'"
  local b="UPDATE private.stock_schema_migrations SET sha256 = repeat('1', 64) WHERE version = 'registration'"
  sql_verify_fails 'product-source' "$a" && damaged "$a" 'product-source' \
    && sql_verify_fails 'registration' "$b" && damaged "$b" 'registration'; }
c11() {
  local a="UPDATE private.stock_schema_migrations SET name = 'supabase/module/products/$other.sql' WHERE version = 'product-source'"
  local b="UPDATE private.platform_migrations SET name = 'stock-old.sql' WHERE module = 'stock' AND version = '$cutoff'"
  sql_verify_fails "products/$other.sql" "$a" && damaged "$a" "products/$other.sql" \
    && sql_verify_fails 'stock-old.sql' "$b" && damaged "$b" 'stock-old.sql'; }
c12() { local d="UPDATE private.stock_schema_migrations SET kind = 'migration' WHERE version = 'registration'"
  sql_verify_fails 'registration' "$d" && damaged "$d" 'registration'; }
c13() { local d="UPDATE private.stock_module_state SET product_source = '$other'"
  sql_verify_fails 'product.source' "$d" && damaged "$d" 'product.source'; }
c14() {
  ACCESS_LEDGER=off STOCK_INSTALLER="$tree/scripts/stock-db.sh" bash tests/standalone/env.sh rebuild "$customer" \
    > "$work/logs/14-build.log" 2>&1 || { why="install on Access without a shared ledger failed (logs/14-build.log)"; return 1; }
  ! has_platform || { why="this Access installation has a shared ledger"; return 1; }
  expect_ok "verify" S verify || return 1
  local before; before="$(fp)"
  expect_ok "repeat install" S install && unchanged "repeat install" "$before" \
    && sql_verify_fails 'product-source' "DELETE FROM private.stock_schema_migrations WHERE version = 'product-source'"; }
c15() {
  q -c "INSERT INTO private.platform_migrations (module, version, name, checksum)
        VALUES ('integrity_probe', '1', 'probe.sql', repeat('c', 64))" >/dev/null
  local others; others="$(q -c "SELECT string_agg(row_to_json(p)::text, ' ' ORDER BY module, version) FROM private.platform_migrations p WHERE module <> 'stock'")"
  expect_ok "verify" S verify && expect_ok "repeat install" S install || return 1
  migration 20991231000001 "$(marker one)"
  expect_ok "install with a pending migration" S install || return 1
  echo '-- refreshed' >> "$tree/supabase/module/register.sql"
  expect_ok "registration refresh" S install && expect_ok "verify" S verify || return 1
  sql_is "other modules' ledger rows" "SELECT string_agg(row_to_json(p)::text, ' ' ORDER BY module, version) FROM private.platform_migrations p WHERE module <> 'stock'" "$others"; }

# Source integrity
c16() { echo '-- changed' >> "$tree/supabase/module/baseline/stock.sql"
  local before; before="$(fp)"
  expect_fail "verify" 'baseline' S verify && expect_fail "install" 'baseline' S install && unchanged "install" "$before"; }
adapter_changed() { # adapter_changed <standalone|rhino>
  echo '-- a harmless comment' >> "$tree/supabase/module/products/$1.sql"
  local before; before="$(fp)"
  if [ "$1" = "$src" ]; then
    expect_fail "verify" "products/$1.sql" S verify && expect_fail "install" "products/$1.sql" S install \
      && unchanged "install" "$before"
  else # not this installation's adapter: nothing to detect
    expect_ok "verify ($1 is not installed here)" S verify && expect_ok "install" S install && unchanged "install" "$before"
  fi; }
c17() { adapter_changed standalone; }
c18() { adapter_changed rhino; }
c19() { rm "$tree/supabase/module/products/$src.sql"
  local before; before="$(fp)"
  expect_fail "verify" "products/$src.sql" S verify && expect_fail "install" "products/$src.sql" S install \
    && unchanged "install" "$before"; }
c20() { migration 20991231000001 "$(marker one)"
  expect_ok "apply" S install || return 1
  echo '-- edited' >> "$tree/supabase/migrations/20991231000001_stock_integrity_01.sql"
  local before; before="$(fp)"
  expect_fail "verify" '20991231000001' S verify && expect_fail "install" '20991231000001' S install && unchanged "install" "$before"; }
c21() { migration 20991231000001 "$(marker one)"
  expect_ok "apply" S install || return 1
  rm "$tree/supabase/migrations/20991231000001_stock_integrity_01.sql"
  local before; before="$(fp)"
  expect_fail "verify" '20991231000001' S verify && expect_fail "install" '20991231000001' S install && unchanged "install" "$before"; }
c22() {
  printf 'BEGIN;\n%s\nCOMMIT;\n' "$(marker one)" > "$tree/supabase/migrations/20991231000001_stock_integrity_a.sql"
  printf 'BEGIN;\n%s\nCOMMIT;\n' "$(marker two)" > "$tree/supabase/migrations/20991231000001_stock_integrity_b.sql"
  local before; before="$(fp)"
  expect_fail "verify" 'duplicate.*20991231000001|20991231000001.*duplicate' S verify \
    && expect_fail "install" 'duplicate.*20991231000001|20991231000001.*duplicate' S install && unchanged "install" "$before"; }
c23() { migration 20991231000002 "$(marker two)"
  expect_ok "apply the later one" S install || return 1
  migration 20991231000001 "$(marker one)"
  local before; before="$(fp)"
  expect_fail "verify" 'order' S verify && expect_fail "install" 'order' S install && unchanged "install" "$before" \
    && [ "$(exists_fn one)" = f ] || { why="${why:-the out-of-order migration ran}"; return 1; }
  sql_verify_fails '20261212000001' "INSERT INTO private.stock_schema_migrations (version, kind, name, sha256)
      VALUES ('20261212000001', 'migration', 'supabase/migrations/20261212000001_stock_pieces.sql', repeat('d', 64));
    INSERT INTO private.platform_migrations (module, version, name, checksum)
      VALUES ('stock', '20261212000001', '20261212000001_stock_pieces.sql', repeat('d', 64))"; }
c24() { migration 20991231000001 "$(marker one)"
  local file="$tree/supabase/migrations/20991231000001_stock_integrity_01.sql"
  expect_ok "verify with a pending migration" S verify && mentions "verify" '1 pending' || return 1
  expect_ok "install" S install && [ "$(exists_fn one)" = t ] || { why="${why:-not applied}"; return 1; }
  sql_is "private record" "SELECT kind || '|' || name || '|' || sha256 FROM private.stock_schema_migrations WHERE version = '20991231000001'" \
    "migration|supabase/migrations/20991231000001_stock_integrity_01.sql|$(sha "$file")" || return 1
  if has_platform; then sql_is "shared record" "SELECT name || '|' || checksum FROM private.platform_migrations WHERE module = 'stock' AND version = '20991231000001'" \
    "20991231000001_stock_integrity_01.sql|$(sha "$file")" || return 1; fi
  expect_ok "verify" S verify || return 1
  local before; before="$(fp)"
  expect_ok "repeat install" S install && unchanged "repeat install" "$before"; }

# Registration, customer configuration, recovery (27 -> 25 -> 28 share a database)
c27() {
  q -1 -o /dev/null -f tests/standalone/fixtures/test-data.sql || { why="fixture"; return 1; }
  q -1 -c "
    DELETE FROM public.role_permissions rp USING public.roles r, public.permissions p
     WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = 'admin' AND p.app = 'stock'
       AND (p.action = 'print' OR p.resource = 'products');
    INSERT INTO public.role_permissions (role_id, permission_id) SELECT r.id, p.id FROM public.roles r, public.permissions p
     WHERE r.name = 'viewer' AND p.app = 'stock' AND p.action = 'scan';
    INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT '00000000-0000-4000-8000-000000000003', id, false
      FROM public.permissions WHERE app = 'stock' AND action = 'print';
    INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT '00000000-0000-4000-8000-000000000007', id, true
      FROM public.permissions WHERE app = 'stock' AND action = 'manage';" >/dev/null || { why="customizing"; return 1; }
  custom="$(customer_config)"
  local before; before="$(fp)"
  expect_ok "repeat install" S install && unchanged "repeat install with customer overrides" "$before"; }
c25() {
  ninth_permission || return 1
  local old new before
  old="$(q -c "SELECT sha256 FROM private.stock_schema_migrations WHERE version = 'registration'")"
  new="$(sha "$tree/supabase/module/register.sql")"
  # A refresh that fails half-way changes nothing.
  cp "$tree/supabase/module/register.sql" "$work/register.good"
  echo 'SELECT 1 / 0;' >> "$tree/supabase/module/register.sql"
  before="$(fp)"
  run S install >/dev/null && { why="a failing refresh succeeded"; return 1; }
  unchanged "failed refresh" "$before" || return 1
  cp "$work/register.good" "$tree/supabase/module/register.sql"
  expect_ok "refresh" S install || return 1
  sql_is "private registration checksum" "SELECT sha256 FROM private.stock_schema_migrations WHERE version = 'registration'" "$new" || return 1
  if has_platform; then sql_is "shared registration checksum" "SELECT checksum FROM private.platform_migrations WHERE module = 'stock' AND version = 'registration'" "$new" || return 1; fi
  sql_is "new permission with its default roles" "SELECT string_agg(r.name, ',' ORDER BY r.name) FROM public.role_permissions rp
    JOIN public.roles r ON r.id = rp.role_id JOIN public.permissions p ON p.id = rp.permission_id
    WHERE p.app = 'stock' AND p.action = 'export'" "admin,super_admin" || return 1
  [ "$old" != "$new" ] || { why="the checksum did not change"; return 1; }
  expect_ok "verify" S verify || return 1
  before="$(fp)"
  expect_ok "repeat install" S install && unchanged "repeat install after refresh" "$before"; }
c28() { [ -n "${custom:-}" ] || { why="no customer configuration recorded (case 27)"; return 1; }
  local now; now="$(customer_config)"
  [ "$now" = "$custom" ] || { why="customer configuration changed: $(diff <(tr ' ' '\n' <<<"$custom") <(tr ' ' '\n' <<<"$now") | grep '^[<>]' | head -3 | tr '\n' ' ')"; return 1; }; }

c26() { local before; before="$(fp)"
  expect_ok "repeat install" S install && unchanged "repeat install" "$before"; }
c29() { ninth_permission || return 1
  q -c "DELETE FROM private.stock_schema_migrations WHERE version = 'product-source'" >/dev/null
  local before; before="$(fp)"
  expect_fail "install" 'product-source' S install && unchanged "refused install" "$before" \
    && sql_is "ninth permission" "SELECT count(*) FROM public.permissions WHERE app = 'stock' AND action = 'export'" 0; }
c30() { migration 20991231000001 "$(marker one)"
  q -c "DELETE FROM private.stock_schema_migrations WHERE version = 'registration'" >/dev/null
  local before; before="$(fp)"
  expect_fail "install" 'registration' S install && unchanged "refused install" "$before" \
    && sql_is "pending migration" "SELECT to_regprocedure('private.stock_integrity_one()') IS NULL" t; }
c31() { migration 20991231000001 "$(marker one)
SELECT 1 / 0;"
  local before; before="$(fp)"
  if run S install; then why="a failing migration was reported as applied"; return 1; fi
  unchanged "failed migration" "$before" && [ "$(exists_fn one)" = f ] \
    && sql_is "private record" "SELECT count(*) FROM private.stock_schema_migrations WHERE version = '20991231000001'" 0 \
    && { ! has_platform || sql_is "shared record" "SELECT count(*) FROM private.platform_migrations WHERE version = '20991231000001'" 0; }; }
c32() {
  # (a) The first installation transaction fails at its end: nothing is left, and a retry installs.
  cp -R "$tree" "$work/broken"; echo 'SELECT 1 / 0;' >> "$work/broken/supabase/module/register.sql"
  STOCK_INSTALLER="$work/broken/scripts/stock-db.sh" bash tests/standalone/env.sh rebuild "$customer" > "$work/logs/32-broken.log" 2>&1 \
    && { why="the broken installation succeeded"; rm -rf "$work/broken"; return 1; }
  rm -rf "$work/broken"
  sql_is "after the interrupted installation" "SELECT (to_regclass('private.stock_module_state') IS NULL AND to_regclass('public.stock_pieces') IS NULL
    AND NOT EXISTS (SELECT FROM public.connected_apps WHERE key = 'stock') AND NOT EXISTS (SELECT FROM public.permissions WHERE app = 'stock')
    AND (to_regclass('private.platform_migrations') IS NULL OR NOT EXISTS (SELECT FROM private.platform_migrations WHERE module = 'stock')))::text" true || return 1
  expect_ok "retry" S install && expect_ok "verify" S verify --expect-empty || return 1
  # (b) The second of two later migrations fails: the first stays, and a retry applies only the second.
  migration 20991231000001 "$(marker one)"
  migration 20991231000002 "$(marker two)
SELECT 1 / 0;"
  run S install && { why="a failing migration was reported as applied"; return 1; }
  [ "$(exists_fn one)" = t ] && [ "$(exists_fn two)" = f ] || { why="not stopped at the failing migration"; return 1; }
  migration 20991231000002 "$(marker two)"
  expect_ok "resume" S install && mentions "resume" '1 pending migration\(s\) applied' && [ "$(exists_fn two)" = t ] \
    && expect_ok "verify" S verify; }
c33() { local before; before="$(fp)"
  expect_fail "switch" 'product source' env STOCK_PRODUCT_SOURCE="$other" bash "$tree/scripts/stock-db.sh" install \
    && unchanged "refused switch" "$before"; }
c34() { local before; before="$(fp)"
  expect_ok "verify" S verify && expect_ok "verify --database-only" S verify --database-only && expect_ok "status" S status \
    && expect_ok "drift" S drift && expect_ok "security" S security && expect_ok "check" S check \
    && run S catalog >/dev/null && unchanged "read-only commands" "$before" || return 1
  echo "UPDATE private.stock_module_state SET updated_at = now();" >> "$tree/supabase/module/checks/verify.sql"
  expect_fail "a verify.sql that writes" 'read-only' S verify && unchanged "verify" "$before"; }
c35() { local a b
  shape() { { q -c "SELECT string_agg(version || kind || name || sha256, ' ' ORDER BY version) FROM private.stock_schema_migrations"
    q -c "SELECT string_agg(module || version || name || checksum, ' ' ORDER BY module, version) FROM private.platform_migrations"
    q -c "SELECT version || baseline || product_source || (access_contract - 'verified_at')::text FROM private.stock_module_state"
    q -v scope=all -f "$work/pristine/supabase/module/checks/catalog.sql"; } | shasum -a 256 | cut -c1-16; }
  a="$(shape)"; fresh; b="$(shape)"
  [ "$a" = "$b" ] || { why="two clean builds differ ($a vs $b)"; return 1; }
  echo "clean builds: $a"; }

# ---------------------------------------------------------------------------
passed=0 failed=()
run_case() { # run_case <n> <title> [chain]
  local n="$1" fn="c$1" log="$work/logs/$1.log"
  why=""
  if "$fn" >> "$log" 2>&1; then
    passed=$((passed + 1)); printf '[integrity:%s] PASS %2s %s\n' "$customer" "$n" "$2"
  else
    failed+=("$n"); printf '[integrity:%s] FAIL %2s %s: %s\n' "$customer" "$n" "$2" "${why:-see log}"
  fi
  [ "${3:-}" = chain ] && return
  reset_tree
  [ "$(fp 2>/dev/null)" = "$F0" ] || fresh
}

say "building a clean installation ($src product source)"
reset_tree; fresh

run_case 01 "Missing private baseline record"
run_case 02 "Missing private product-source record"
run_case 03 "Missing private registration record"
run_case 04 "Missing shared baseline record"
run_case 05 "Missing shared product-source record"
run_case 06 "Missing shared registration record"
run_case 07 "Required record missing from both ledgers"
run_case 08 "Unexpected private ledger records"
run_case 09 "Unexpected shared Stock ledger record"
run_case 10 "Conflicting checksums between ledgers"
run_case 11 "Incorrect file identity"
run_case 12 "Incorrect record kind"
run_case 13 "Incorrect installed product-source configuration"
run_case 14 "Valid installation without the optional shared ledger"
run_case 15 "Unrelated module records preserved unchanged"
run_case 16 "Changed baseline file"
run_case 17 "Changed standalone product-source file"
run_case 18 "Changed Rhino-compatible product-source file"
run_case 19 "Missing selected product-source file"
run_case 20 "Modified previously applied migration"
run_case 21 "Missing previously applied migration"
run_case 22 "Duplicate migration versions"
run_case 23 "Invalid migration history"
run_case 24 "Legitimately pending migration"
run_case 26 "Repeated installation produces no unintended changes"
run_case 27 "Existing permission overrides survive repeated installation" chain
run_case 25 "Intentional registration refresh" chain
run_case 28 "Existing customer grants survive registration refresh"
run_case 29 "Corrupted history prevents registration mutations"
run_case 30 "Corrupted history prevents pending migrations"
run_case 31 "Failed migration rolls back both ledger writes"
run_case 32 "Interrupted installation can safely resume"
run_case 33 "Product-source switching remains prohibited"
run_case 34 "Verification performs no database mutations"
run_case 35 "Repeated clean builds produce equivalent database catalogs"

# Leave a clean installation made by this checkout's own installer.
bash tests/standalone/env.sh rebuild "$customer" > "$work/logs/final.log" 2>&1 || say "WARNING: final rebuild failed"
if [ ${#failed[@]} -eq 0 ]; then
  say "all $passed cases passed"
else
  say "$passed passed, ${#failed[@]} failed: ${failed[*]}"
  exit 1
fi

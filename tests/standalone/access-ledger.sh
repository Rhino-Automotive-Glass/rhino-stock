#!/usr/bin/env bash
# How a Stock installation gets Access's shared ledger
# (private.platform_migrations): 17 numbered cases for the provisioningLedger
# contract that rhino-access publishes in supabase/module.json, for the
# refusals when it cannot be used, and for the deliberate installation
# without a shared ledger (ACCESS_LEDGER=off).
#
#   bash tests/standalone/access-ledger.sh [all|customer-a|customer-b] [--against <git-rev>]
#
# all (default) runs customer B (standalone products), then customer A.
#
# DESTRUCTIVE for that customer's local test database only: it is rebuilt
# several times and left as a clean installation. rhino-access ($ACCESS_REPO,
# default ../rhino-access) is only read: every case works on a temporary copy
# of its scripts/db and supabase files. It must publish a usable contract.
#
# --against <rev> runs tests/standalone/env.sh from that git revision, to show
# which cases an older implementation fails.
set -uo pipefail
export LC_ALL=C

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
die() { echo "[access-ledger] ERROR: $*" >&2; exit 2; }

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
  customer-a) src=rhino ;;
  customer-b) src=standalone ;;
esac
# This checkout's own project, whatever its ports: env.sh refuses any other address.
bash tests/standalone/env.sh start "$customer" >/dev/null 2>&1 || die "$customer could not be started"
DB_URL="$(bash tests/standalone/env.sh urls "$customer" | sed -n 's/^DB_URL="\(.*\)"$/\1/p')"
[ -n "$DB_URL" ] || die "$customer has no local database"
say() { echo "[access-ledger:$customer] $*"; }
unset ACCESS_LEDGER STOCK_INSTALLER

work="$(mktemp -d "${TMPDIR:-/tmp}/stock-access-ledger.XXXXXX")"
env_sh=tests/standalone/env.sh
trap 'chmod -R u+rwX "$work" 2>/dev/null; rm -rf "$work"; [ -z "$against" ] || rm -f "tests/standalone/.env-against-$$.sh"' EXIT
mkdir -p "$work/logs" "$work/snap"
if [ -n "$against" ]; then
  env_sh="tests/standalone/.env-against-$$.sh"
  git show "$against:tests/standalone/env.sh" > "$env_sh" || die "cannot read env.sh at $against"
  say "testing tests/standalone/env.sh at $(git rev-parse --short "$against")"
fi

# The published files of Access, as they are now. Everything below uses copies.
access_repo="${ACCESS_REPO:-$root/../rhino-access}"
mkdir -p "$work/access/scripts" "$work/access/supabase"
cp -R "$access_repo/scripts/db" "$work/access/scripts/" || die "no rhino-access checkout at $access_repo"
for part in module.json baseline migrations provisioning; do
  [ ! -e "$access_repo/supabase/$part" ] || cp -R "$access_repo/supabase/$part" "$work/access/supabase/"
done
mkdir "$work/probe"
node tests/standalone/access-contract.mjs "$work/access" "$work/probe" \
  || die "BLOCKED: rhino-access at $access_repo does not publish a usable provisioningLedger contract (above); no case was run"
ledger_file="$(sed -n 's/^ledger_file=//p' "$work/probe/contract")"
access_steps="$(cut -d'|' -f1-3 "$work/probe/plan")"

acc="$work/copy" # this case's own copy of Access
new_copy() { [ ! -e "$acc" ] || chmod -R u+rwX "$acc"; rm -rf "$acc"; cp -R "$work/access" "$acc"; }
manifest() { # manifest <JavaScript that edits m>
  node -e 'const fs=require("fs"); const [f,code]=process.argv.slice(1); const m=JSON.parse(fs.readFileSync(f,"utf8")); new Function("m",code)(m); fs.writeFileSync(f,JSON.stringify(m,null,2))' \
    "$acc/supabase/module.json" "$1"
}
E() { ACCESS_REPO="$acc" bash "$env_sh" "$1" "$customer"; }
q() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }

# Installers for the cases: one that stops after Access, one that runs the
# real installation and then tampers with one of Access's records.
installer_copy() { # installer_copy <name> <what replaces "install">
  mkdir -p "$work/$1/scripts" "$work/$1/supabase"
  cp scripts/stock-db.sh "$work/$1/scripts/real.sh"
  cp -R supabase/module supabase/migrations "$work/$1/supabase/"
  printf '#!/usr/bin/env bash\nreal="$(dirname "$0")/real.sh"\n[ "$1" = install ] || exec bash "$real" "$@"\n%s\n' "$2" > "$work/$1/scripts/stock-db.sh"
}
installer_copy stop 'echo "stopping before Stock (test)" >&2; exit 1'
installer_copy tamper 'bash "$real" "$@" || exit 1
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -c "UPDATE private.platform_migrations SET applied_at = applied_at - interval '"'1 day'"' WHERE module = '"'access'"'"'

# Everything an installation could change: all ledgers, Access's application,
# permission and grant rows (with timestamps), and the whole catalog.
fp() {
  local t rows=""
  for t in private.platform_migrations private.stock_schema_migrations private.stock_module_state \
           public.connected_apps public.permissions public.role_permissions public.user_permissions; do
    [ "$(q -c "SELECT to_regclass('$t') IS NOT NULL")" = t ] || continue
    rows="${rows:+$rows UNION ALL }SELECT '$t ' || row_to_json(x)::text FROM $t x"
  done
  { [ -z "$rows" ] || q -c "SELECT string_agg(l, E'\n' ORDER BY l) FROM ($rows) t(l)"
    q -v scope=all -f supabase/module/checks/catalog.sql; } | shasum -a 256 | cut -c1-16
}
others() { q -c "SELECT row_to_json(p) FROM private.platform_migrations p WHERE module <> 'stock' ORDER BY module, version"; }

# Assertions. Each sets $why and returns 1 on failure.
why="" out=""
run() { out="$("$@" 2>&1)"; local rc=$?; printf '$ %s\n%s\n[exit %s]\n' "$*" "$out" "$rc"; return $rc; }
ok() { local what="$1"; shift
  run "$@" || { why="$what: expected success, got: $(grep -m2 -E 'ERROR|\[access-contract\]' <<<"$out" | tr '\n' ' ')"; return 1; }; }
sql_is() { local got; got="$(q -c "$2")"; [ "$got" = "$3" ] || { why="$1: expected '$3', got '$got'"; return 1; }; }
mentions() { grep -Eqi -- "$2" <<<"$out" || { why="$1: output does not mention /$2/"; return 1; }; }
nothing_installed() {
  sql_is "after $1" "SELECT to_regclass('private.platform_migrations') IS NULL AND to_regclass('public.roles') IS NULL
    AND to_regclass('private.stock_module_state') IS NULL AND to_regclass('public.stock_pieces') IS NULL" t; }
no_stock() {
  sql_is "after $1" "SELECT to_regclass('private.stock_module_state') IS NULL AND to_regclass('public.stock_pieces') IS NULL
    AND NOT EXISTS (SELECT FROM public.connected_apps WHERE key = 'stock')" t; }
# Stock's migrations after the baseline, in version order: every installation takes them.
later_files() { local f; for f in supabase/migrations/*.sql; do
  [[ "$(basename "$f")" > 20261220000001_z ]] && printf '%s\n' "$f"; done; return 0; }
later_records() { later_files | while read -r f; do b="$(basename "$f")"; printf ' %s|%s|%s' "${b%%_*}" "$b" "$(sha "$f")"; done; }
later_versions() { later_files | while read -r f; do b="$(basename "$f")"; printf ' %s' "${b%%_*}"; done; }
# The database is a complete ledger-aware installation.
with_shared_ledger() { local what="$1"
  sql_is "$what: shared ledger" "SELECT to_regclass('private.platform_migrations') IS NOT NULL" t || return 1
  sql_is "$what: Access records" "SELECT string_agg(version || '|' || name || '|' || checksum, E'\n' ORDER BY version) FROM private.platform_migrations WHERE module = 'access'" "$access_steps" || return 1
  sql_is "$what: Stock records" "SELECT string_agg(version || '|' || name || '|' || checksum, ' ' ORDER BY version) FROM private.platform_migrations WHERE module = 'stock'" \
    "20261220000001|stock.sql|$(sha supabase/module/baseline/stock.sql)$(later_records) product-source|$src.sql|$(sha "supabase/module/products/$src.sql") registration|register.sql|$(sha supabase/module/register.sql)"; }
# Refused on what Access publishes: before the reset, so nothing changed.
refused() { # refused <what> <pattern>
  local before; before="$(fp)"
  if run E rebuild; then why="$1: accepted, but it must refuse"; return 1; fi
  mentions "$1" "$2" || return 1
  if grep -q 'installing Access\|resetting' <<<"$out"; then why="$1: it started installing"; return 1; fi
  [ "$(fp)" = "$before" ] || { why="$1: the database changed"; return 1; }; }
# Access installed, Stock not.
access_only() {
  if STOCK_INSTALLER="$work/stop/scripts/stock-db.sh" run E rebuild; then why="the stub installer did not stop"; return 1; fi
  mentions "Access only" 'stopping before Stock' && no_stock "Access only"; }

# ---------------------------------------------------------------------------
c01() {
  # The SQL that runs is Access's file: a mark in the copy reaches the database.
  echo "COMMENT ON COLUMN private.platform_migrations.name IS 'mark from the published file';" >> "$acc/$ledger_file"
  ok "rebuild" E rebuild && mentions "rebuild" "shared ledger from Access's $ledger_file" && with_shared_ledger "rebuild" \
    && sql_is "the published SQL" "SELECT col_description('private.platform_migrations'::regclass, 3)" 'mark from the published file' \
    && ok "verify" env DB_URL="$DB_URL" bash scripts/stock-db.sh verify --expect-empty; }
c02() {
  # access-db.sh without any ledger SQL, whatever the checkout's looks like.
  printf '#!/usr/bin/env bash\necho "access-db.sh must not be used" >&2\nexit 97\n' > "$acc/scripts/db/access-db.sh"
  ok "rebuild" E rebuild && with_shared_ledger "rebuild"; }
c03() { manifest 'delete m.provisioningLedger'; refused "no contract" 'does not publish provisioningLedger'; }
c04() { local v
  for v in 2 0 '"1"' null undefined; do
    new_copy; manifest "m.provisioningLedger.version = $v"
    refused "version $v" 'unsupported provisioningLedger version' || return 1
  done; }
c05() {
  rm "$acc/$ledger_file"; refused "missing file" 'ledger SQL is missing' || return 1
  mkdir "$acc/$ledger_file"; refused "a directory" 'is not a file' || return 1
  new_copy; chmod 000 "$acc/$ledger_file"; refused "unreadable file" 'cannot be read'; }
c06() {
  : > "$acc/$ledger_file"; refused "empty file" 'ledger SQL is empty' || return 1
  printf '\n  \n' > "$acc/$ledger_file"; refused "blank file" 'ledger SQL is empty' || return 1
  printf -- '-- CREATE TABLE private.platform_migrations ();\n/* nothing */\n' > "$acc/$ledger_file"
  refused "only comments" 'ledger SQL is empty'; }
c07() { local path name="${ledger_file#supabase/}"
  cp "$acc/$ledger_file" "$work/outside.sql"; cp "$acc/$ledger_file" "$acc/outside.sql"
  for path in "../outside.sql" "provisioning/../../outside.sql" "$work/outside.sql" "./$name" "provisioning\\\\x.sql" \
              "https://example.test/x.sql" "provisioning//x.sql" "" "provisioning/platform-migrations.sh"; do
    manifest "m.provisioningLedger.file = '$path'"
    refused "path '$path'" 'unsafe path' || return 1
  done
  manifest "m.provisioningLedger.file = ['$name']"; refused "a path that is not text" 'unsafe path' || return 1
  manifest "delete m.provisioningLedger.file"; refused "no path" 'unsafe path' || return 1
  new_copy; rm "$acc/$ledger_file"; ln -s "$work/outside.sql" "$acc/$ledger_file"
  refused "a link out of the module" 'through a link out of' || return 1
  new_copy; mv "$acc/$ledger_file" "$acc/supabase/provisioning/real.sql"; ln -s real.sql "$acc/$ledger_file"
  refused "a link inside the module" 'through a link'; }
c08() { local t
  for t in '"public.platform_migrations"' '"private.other_ledger"' '"platform_migrations"' null; do
    new_copy; manifest "m.provisioningLedger.table = $t"
    refused "table $t" 'provisioningLedger table is' || return 1
  done
  new_copy; perl -pi -e 's/private\.platform_migrations/private.other_ledger/g' "$acc/$ledger_file"
  refused "SQL for another table" 'must create exactly the table private\.platform_migrations'; }
c09() {
  echo 'SELECT 1 / 0;' >> "$acc/$ledger_file"
  if run E rebuild; then why="a failing ledger was accepted"; return 1; fi
  mentions "failing SQL" 'could not be initialized' && nothing_installed "failing ledger SQL" || return 1
  # SQL that runs, but leaves no usable ledger.
  new_copy; echo 'DROP TABLE private.platform_migrations;' >> "$acc/$ledger_file"
  if run E provision; then why="a ledger that is not there was accepted"; return 1; fi
  mentions "no table" 'could not be initialized' && nothing_installed "SQL that leaves no ledger" || return 1
  new_copy; perl -0pi -e 's/PRIMARY KEY \(module, version\)/PRIMARY KEY (module)/' "$acc/$ledger_file"
  if run E provision; then why="a ledger with another key was accepted"; return 1; fi
  mentions "another key" 'not keyed by module and version' && nothing_installed "a ledger with another key" || return 1
  # The same database installs once the file is right.
  new_copy; ok "retry" E provision && with_shared_ledger "retry"; }
c10() {
  # Deliberate: works without looking at the contract, which this copy lacks.
  manifest 'delete m.provisioningLedger'; rm -r "$acc/supabase/provisioning"
  export ACCESS_LEDGER=off
  ok "ACCESS_LEDGER=off" E rebuild && mentions "ACCESS_LEDGER=off" 'without the shared ledger, on purpose' \
    && sql_is "ledger-free installation" "SELECT to_regclass('private.platform_migrations') IS NULL" t \
    && sql_is "Stock's own ledger" "SELECT string_agg(version, ' ' ORDER BY version) FROM private.stock_schema_migrations" "20261220000001$(later_versions) product-source registration" \
    && ok "verify" env DB_URL="$DB_URL" bash scripts/stock-db.sh verify --expect-empty || { unset ACCESS_LEDGER; return 1; }
  local before; before="$(fp)"
  ok "repeat" E provision && [ "$(fp)" = "$before" ] || { why="${why:-the repeat changed the database}"; unset ACCESS_LEDGER; return 1; }
  unset ACCESS_LEDGER
  # Stock's installer itself still accepts such a database...
  ok "stock-db.sh install" env DB_URL="$DB_URL" STOCK_PRODUCT_SOURCE="$src" bash scripts/stock-db.sh install && [ "$(fp)" = "$before" ] \
    || { why="${why:-stock-db.sh changed the database}"; return 1; }
  # ...but the default provisioning does not take it for a normal one.
  new_copy
  if run E provision; then why="a ledger-free installation passed as a normal one"; return 1; fi
  mentions "default on a ledger-free installation" 'has no shared ledger' && [ "$(fp)" = "$before" ] || { why="${why:-the refusal changed the database}"; return 1; }; }
c11() {
  ok "load" E load && with_shared_ledger "load" || return 1
  run E reset >/dev/null; ok "reset, provision" E provision && with_shared_ledger "reset, provision" || return 1
  ok "ACCESS_LEDGER=on" env ACCESS_LEDGER=on ACCESS_REPO="$acc" bash "$env_sh" rebuild "$customer" && with_shared_ledger "ACCESS_LEDGER=on" || return 1
  # And with it present, off is refused instead of ignored.
  local before; before="$(fp)"
  if ACCESS_LEDGER=off run E provision; then why="off was accepted on a database with the shared ledger"; return 1; fi
  mentions "off on a normal installation" 'has the shared ledger' && [ "$(fp)" = "$before" ] || { why="${why:-the refusal changed the database}"; return 1; }; }
c12() {
  access_only || return 1
  q -c "INSERT INTO private.platform_migrations (module, version, name, checksum) VALUES ('other_module', '1', 'other.sql', repeat('c', 64))"
  local before; before="$(others)"
  [ "$(grep -c '"module":"access"' <<<"$before")" = "$(grep -c . <<<"$access_steps")" ] || { why="Access's records are not all there before Stock"; return 1; }
  ok "Stock on it" E provision && [ "$(others)" = "$before" ] || { why="${why:-other records changed}"; return 1; }
  ok "again" E provision && [ "$(others)" = "$before" ] && with_shared_ledger "afterwards" || { why="${why:-other records changed}"; return 1; }
  # An installer that touches Access's records is caught.
  if STOCK_INSTALLER="$work/tamper/scripts/stock-db.sh" run E rebuild; then why="a changed Access record went unnoticed"; return 1; fi
  mentions "tampering installer" "changed another module's records"; }
c13() {
  # Only the published plan stays where it was; every other script moves.
  mkdir -p "$acc/scripts/provisioner"
  find "$acc/scripts/db" -mindepth 1 -maxdepth 1 ! -name install-plan.sh ! -name emit-install.sh -exec mv {} "$acc/scripts/provisioner/" \;
  [ "$(ls "$acc/scripts/db" | tr '\n' ' ')" = 'emit-install.sh install-plan.sh ' ] || { why="could not move Access's scripts"; return 1; }
  ok "rebuild" E rebuild && with_shared_ledger "rebuild"; }
c14() {
  ok "load" E load || return 1
  q -1 -c "
    DELETE FROM public.role_permissions rp USING public.roles r, public.permissions p
     WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = 'admin' AND p.app = 'stock' AND p.action = 'print';
    INSERT INTO public.role_permissions (role_id, permission_id) SELECT r.id, p.id FROM public.roles r, public.permissions p
     WHERE r.name = 'viewer' AND p.app = 'stock' AND p.action = 'scan';
    INSERT INTO public.user_permissions (user_id, permission_id, granted) SELECT '00000000-0000-4000-8000-000000000003', id, false
      FROM public.permissions WHERE app = 'stock' AND action = 'print';
    UPDATE public.connected_apps SET display_name = 'Inventario del cliente' WHERE key = 'stock';" || { why="customizing"; return 1; }
  local before; before="$(fp)"
  ok "second provision" E provision && ok "third provision" E provision && [ "$(fp)" = "$before" ] && with_shared_ledger "repeated" \
    || { why="${why:-repeated provisioning changed the installation}"; return 1; }; }
c15() {
  echo '{ "module": "access", ' > "$acc/supabase/module.json"; refused "invalid JSON" 'cannot read Access.s manifest' || return 1
  local e
  for e in 'm.module = "stock"|not Access.s manifest' 'm.schemaVersion = 2|unsupported Access manifest' \
           'm.provisioningLedger = "provisioning/platform-migrations.sql"|malformed provisioningLedger' \
           'm.provisioningLedger = []|malformed provisioningLedger' 'm.provisioningLedger = null|malformed provisioningLedger'; do
    new_copy; manifest "${e%%|*}"; refused "${e%%|*}" "${e#*|}" || return 1
  done
  new_copy; echo 'COMMIT;' >> "$acc/$ledger_file"; refused "transaction control" 'transaction control' || return 1
  new_copy; echo '\echo hello' >> "$acc/$ledger_file"; refused "psql meta-command" 'meta-command' || return 1
  new_copy; perl -pi -e 's/^echo "access\|\$cutoff.*//' "$acc/scripts/db/install-plan.sh"; refused "plan without the baseline" 'does not start with its baseline' || return 1
  new_copy; echo 'exit 3' >> "$acc/scripts/db/install-plan.sh"; refused "failing plan" 'install plan failed' || return 1
  new_copy; rm "$acc"/supabase/migrations/20261221000000_*.sql; refused "plan older than Stock needs" 'Stock requires Access at 20261221000000 or later' || return 1
  new_copy; perl -pi -e 's/^COMMIT;$//' "$acc"/supabase/migrations/20261221000000_*.sql; refused "step without COMMIT;" 'exactly one COMMIT;' || return 1
  new_copy; { echo 'BEGIN;'; cat "$acc/$ledger_file"; echo 'COMMIT;'; } > "$acc/supabase/migrations/20991231000001_ledger.sql"
  refused "a step that creates the ledger" 'creates the shared ledger'; }
c16() {
  access_only || return 1
  local d before
  q -c "\\copy private.platform_migrations TO '$work/snap/shared.csv' CSV"
  for d in "DELETE FROM private.platform_migrations WHERE version = '20261221000000'" \
           "UPDATE private.platform_migrations SET checksum = repeat('0', 64) WHERE version = '20261220002000'" \
           "UPDATE private.platform_migrations SET name = 'renamed.sql' WHERE version = '20261220002000'" \
           "INSERT INTO private.platform_migrations (module, version, name, checksum) VALUES ('access', '20991231000001', '20991231000001_x.sql', repeat('0', 64))"; do
    q -c "$d"; before="$(fp)"
    if run E provision; then why="accepted after: $d"; return 1; fi
    mentions "$d" 'are not its install plan' && no_stock "$d" && [ "$(fp)" = "$before" ] || { why="${why:-the refusal changed the database}"; return 1; }
    q -1 -c "DELETE FROM private.platform_migrations" -c "\\copy private.platform_migrations FROM '$work/snap/shared.csv' CSV"
  done
  q -c "DROP FUNCTION private.access_grant_role_permissions(text, text, text, text[])"; before="$(fp)"
  if run E provision; then why="an incomplete Access was accepted"; return 1; fi
  mentions "missing Access function" 'Access is incomplete' && no_stock "an incomplete Access" && [ "$(fp)" = "$before" ] || { why="${why:-the refusal changed the database}"; return 1; }
  q -c "DROP TABLE private.platform_migrations"; before="$(fp)"
  if run E provision; then why="a missing shared ledger was accepted"; return 1; fi
  mentions "missing ledger" 'has no shared ledger' && no_stock "a missing ledger" && [ "$(fp)" = "$before" ] || { why="${why:-the refusal changed the database}"; return 1; }
  run E reset >/dev/null; q -c "CREATE TABLE public.leftover (id integer)"; before="$(fp)"
  if run E provision; then why="a database that is not empty was accepted"; return 1; fi
  mentions "not empty" 'has tables \(public\.leftover\)' && [ "$(fp)" = "$before" ] || { why="${why:-the refusal changed the database}"; return 1; }; }
c17() { local v before; before="$(fp)"
  for v in OFF false no 0 'off '; do
    if ACCESS_LEDGER="$v" run E rebuild; then why="ACCESS_LEDGER='$v' was accepted"; return 1; fi
    mentions "ACCESS_LEDGER='$v'" 'use on \(default\) or off' || return 1
  done
  [ "$(fp)" = "$before" ] || { why="the refusal changed the database"; return 1; }
  # Empty is the default, never off.
  ACCESS_LEDGER='' ok "empty" E rebuild && with_shared_ledger "empty"; }

# ---------------------------------------------------------------------------
fresh() { new_copy; run E rebuild > "$work/logs/fresh.log" 2>&1 || { tail -20 "$work/logs/fresh.log"; die "could not build a clean installation"; }; F0="$(fp)"; }
passed=0 failed=()
run_case() { # run_case <n> <title>
  local n="$1"
  why=""; new_copy
  if "c$n" >> "$work/logs/$n.log" 2>&1; then
    passed=$((passed + 1)); printf '[access-ledger:%s] PASS %2s %s\n' "$customer" "$n" "$2"
  else
    failed+=("$n"); printf '[access-ledger:%s] FAIL %2s %s: %s\n' "$customer" "$n" "$2" "${why:-see log}"
    [ -z "${KEEP_LOGS:-}" ] || { mkdir -p "$KEEP_LOGS"; cp "$work/logs/$n.log" "$KEEP_LOGS/$customer-$n.log"; }
  fi
  unset ACCESS_LEDGER
  [ "$(fp 2>/dev/null)" = "$F0" ] || fresh
}

say "building a clean installation ($src product source) from a copy of $access_repo"
fresh

run_case 01 "Installation through the published manifest contract"
run_case 02 "No ledger SQL in Access's access-db.sh"
run_case 03 "Missing provisioningLedger property"
run_case 04 "Unsupported contract version"
run_case 05 "Missing or unreadable ledger SQL file"
run_case 06 "Empty ledger SQL file"
run_case 07 "Unsafe path in the manifest"
run_case 08 "Incorrect ledger table identity"
run_case 09 "Failed ledger initialization"
run_case 10 "Explicit installation without the shared ledger"
run_case 11 "Normal installations always receive the shared ledger"
run_case 12 "Existing Access records survive the Stock installation"
run_case 13 "Access's internal scripts change location"
run_case 14 "Repeated installation preserves configuration and history"
run_case 15 "Malformed manifest, contract, ledger SQL or install plan"
run_case 16 "Incomplete or altered Access history stops Stock"
run_case 17 "ACCESS_LEDGER accepts only on and off"

# Leave a clean installation made by this checkout, from Access as it is.
ACCESS_REPO="$work/access" bash tests/standalone/env.sh rebuild "$customer" > "$work/logs/final.log" 2>&1 || say "WARNING: final rebuild failed"
if [ ${#failed[@]} -eq 0 ]; then
  say "all $passed cases passed"
else
  say "$passed passed, ${#failed[@]} failed: ${failed[*]}"
  exit 1
fi

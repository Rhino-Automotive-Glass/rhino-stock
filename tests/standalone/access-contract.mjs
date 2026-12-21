#!/usr/bin/env node
// Reads what rhino-access publishes for a provisioner and checks it before
// anything touches a database:
//
//   supabase/module.json            the manifest (module "access"), and its
//                                   provisioningLedger contract, version 1
//   supabase/<provisioningLedger.file>
//                                   the only definition of the shared ledger,
//                                   private.platform_migrations
//   scripts/db/install-plan.sh      the ordered install plan
//
//   node tests/standalone/access-contract.mjs <access-repo> <empty-directory>
//
// Writes into the directory one consistent copy of what it checked, so that
// what runs is what was checked even if the checkout changes meanwhile:
//
//   ledger.sql       the ledger SQL, byte for byte
//   plan             one "version|name|sha256|path" line per install step
//   steps/<name>     each step's file, byte for byte
//   contract         "key=value" lines for the caller's records
//
// Any problem exits 1 with one message on stderr. There is no fallback: a
// caller that wants Access without the shared ledger says so
// (ACCESS_LEDGER=off in tests/standalone/env.sh) and does not run this.
// Never reads Access's shell code for SQL, never connects to a database.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA_VERSION = 1;
const LEDGER_VERSION = 1;
const LEDGER_TABLE = 'private.platform_migrations';
// The Access that Stock's own manifest requires.
const stockManifest = join(dirname(fileURLToPath(import.meta.url)), '../../supabase/module/module.json');
const { minimumMigration } = JSON.parse(readFileSync(stockManifest, 'utf8')).requires.modules.access;
// Names separated by "/", none starting with a dot: no absolute path, no "."
// or ".." segment, no backslash, no URL.
const SAFE_SQL_PATH = /^\w[\w.-]*(?:\/\w[\w.-]*)*\.sql$/;

function fail(message) {
  process.stderr.write(`[access-contract] ${message}\n`);
  process.exit(1);
}
const show = (value) => JSON.stringify(value) ?? 'missing';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The bytes of a file declared relative to Access's module directory. The
// path is checked as written and again as resolved: Access's contract allows
// no links, so both must be the same.
function moduleFile(moduleDir, file, what) {
  if (typeof file !== 'string' || !SAFE_SQL_PATH.test(file)) {
    fail(`unsafe path for ${what}: ${show(file)} (expected a relative .sql path inside Access's supabase/ directory)`);
  }
  const path = join(moduleDir, file);
  let resolved;
  try {
    resolved = realpathSync(path);
  } catch {
    fail(`${what} is missing: supabase/${file}`);
  }
  if (resolved !== path) {
    const outside = !resolved.startsWith(moduleDir + sep);
    fail(`unsafe path for ${what}: supabase/${file} is reached through a link${outside ? " out of Access's supabase/ directory" : ''}`);
  }
  try {
    if (!statSync(path).isFile()) fail(`${what} is not a file: supabase/${file}`);
    return readFileSync(path);
  } catch (error) {
    return fail(`${what} cannot be read: supabase/${file} (${error.code ?? error.message})`);
  }
}

// The statements alone: without comments, strings and dollar-quoted bodies.
const statements = (sql) =>
  sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|\$(\w*)\$[\s\S]*?\$\1\$|'(?:''|[^'])*'/g, ' ');

function readManifest(moduleDir) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(moduleDir, 'module.json'), 'utf8'));
  } catch (error) {
    fail(`cannot read Access's manifest supabase/module.json: ${error.message}`);
  }
  if (!isObject(manifest) || manifest.module !== 'access') {
    fail(`supabase/module.json is not Access's manifest: module is ${show(manifest?.module)}, expected "access"`);
  }
  if (manifest.schemaVersion !== SCHEMA_VERSION) {
    fail(`unsupported Access manifest: schemaVersion is ${show(manifest.schemaVersion)}, expected ${SCHEMA_VERSION}`);
  }
  return manifest;
}

function readLedger(moduleDir, manifest) {
  const contract = manifest.provisioningLedger;
  if (contract === undefined) {
    fail('Access does not publish provisioningLedger in supabase/module.json: its shared ledger definition cannot be found');
  }
  if (!isObject(contract)) fail(`malformed provisioningLedger: ${show(contract)}, expected an object`);
  if (contract.version !== LEDGER_VERSION) {
    fail(`unsupported provisioningLedger version ${show(contract.version)}: Stock supports version ${LEDGER_VERSION}`);
  }
  if (contract.table !== LEDGER_TABLE) {
    fail(`provisioningLedger table is ${show(contract.table)}, expected "${LEDGER_TABLE}"`);
  }
  const bytes = moduleFile(moduleDir, contract.file, "Access's ledger SQL");
  const sql = statements(bytes.toString('utf8'));
  const where = `supabase/${contract.file}`;
  if (!sql.trim()) fail(`Access's ledger SQL is empty: ${where} has no statements`);
  if (sql.includes('\\')) fail(`${where} contains a psql meta-command`);
  if (/(?:^|;)\s*(?:begin|start\s+transaction|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/i.test(sql)) {
    fail(`${where} contains transaction control: the installer runs it in its own transaction`);
  }
  const created = [...sql.matchAll(/\bcreate\s+(?:\w+\s+)*?table\s+(?:if\s+not\s+exists\s+)?([\w."]+)/gi)]
    .map((match) => match[1].replaceAll('"', '').toLowerCase());
  if (created.length !== 1 || created[0] !== LEDGER_TABLE) {
    fail(`${where} must create exactly the table ${LEDGER_TABLE}, found: ${created.join(', ') || 'none'}`);
  }
  return { file: contract.file, bytes };
}

function readPlan(repo, moduleDir, manifest, ledgerFile) {
  let output;
  try {
    output = execFileSync('bash', [join(repo, 'scripts/db/install-plan.sh')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    fail(`Access's install plan failed: ${(error.stderr || error.message).trim()}`);
  }
  const steps = output.split('\n').filter(Boolean).map((line) => {
    const [module, version, path, ...rest] = line.split('|');
    if (module !== 'access' || !/^\d+$/.test(version ?? '') || !path?.startsWith('supabase/') || rest.length) {
      fail(`unexpected line in Access's install plan: ${show(line)}`);
    }
    const file = path.slice('supabase/'.length);
    const bytes = moduleFile(moduleDir, file, `Access's install step ${version}`);
    const lines = bytes.toString('utf8').split('\n');
    for (const word of ['BEGIN;', 'COMMIT;']) {
      if (lines.filter((text) => text === word).length !== 1) {
        fail(`Access's install step ${version} (${path}) must have exactly one ${word} line`);
      }
    }
    if (file === ledgerFile || /\bcreate\s+(?:\w+\s+)*?table\s+(?:if\s+not\s+exists\s+)?"?private"?\."?platform_migrations\b/i.test(statements(bytes.toString('utf8')))) {
      fail(`Access's install step ${version} (${path}) creates the shared ledger: only provisioningLedger may`);
    }
    return { version, path, file, name: basename(path), bytes };
  });
  const baseline = manifest.baseline ?? {};
  if (steps[0]?.version !== baseline.cutoff || steps[0]?.file !== baseline.file) {
    fail(`Access's install plan does not start with its baseline (${show(baseline.file)} at ${show(baseline.cutoff)})`);
  }
  for (const [i, step] of steps.entries()) {
    if (i > 0 && BigInt(step.version) <= BigInt(steps[i - 1].version)) {
      fail(`Access's install plan is out of order: ${step.version} after ${steps[i - 1].version}`);
    }
  }
  if (BigInt(steps.at(-1).version) < BigInt(minimumMigration)) {
    fail(`Access's install plan ends at ${steps.at(-1).version}: Stock requires Access at ${minimumMigration} or later`);
  }
  return steps;
}

const [repoArg, out, ...rest] = process.argv.slice(2);
if (!repoArg || !out || rest.length) fail('usage: access-contract.mjs <access-repo> <empty-directory>');
let repo;
let moduleDir;
try {
  repo = realpathSync(repoArg);
  moduleDir = realpathSync(join(repo, 'supabase'));
} catch {
  fail(`no rhino-access checkout at ${repoArg}`);
}
const manifest = readManifest(moduleDir);
const ledger = readLedger(moduleDir, manifest);
const steps = readPlan(repo, moduleDir, manifest, ledger.file);

mkdirSync(join(out, 'steps'));
writeFileSync(join(out, 'ledger.sql'), ledger.bytes);
for (const step of steps) writeFileSync(join(out, 'steps', step.name), step.bytes);
writeFileSync(join(out, 'plan'), steps.map((s) => `${s.version}|${s.name}|${sha256(s.bytes)}|${s.path}\n`).join(''));
writeFileSync(join(out, 'contract'), [
  `ledger_contract_version=${LEDGER_VERSION}`,
  `ledger_table=${LEDGER_TABLE}`,
  `ledger_file=supabase/${ledger.file}`,
  `ledger_sha256=${sha256(ledger.bytes)}`,
  '',
].join('\n'));

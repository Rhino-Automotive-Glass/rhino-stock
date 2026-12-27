// A pre-provisioned test target: an installation someone else built (the
// platform, or tests/standalone/env.sh earlier), which the tests use as it is.
// Before anything reads or writes it, verifyTarget checks, read-only, that it
// is the disposable local installation the target file says, and refuses on
// the first missing or mismatched item:
//
//   1. the target file: complete, nothing unknown, loopback origins only;
//   2. its Supabase workdir and the owner record of whoever created it
//      (Stock's own: tests/standalone/.state/<customer>.owner.json; the
//      platform's: .local/<customer>/owner.json), private, matching the
//      workdir, project, customer and ports;
//   3. the running Docker containers of that project: names, labels (project
//      and workdir), the exact port bindings and, when recorded, their IDs;
//   4. `supabase status` of the workdir: 127.0.0.1 and those ports only;
//   5. inside the database, in a read-only transaction: the owner's marker
//      (the database comment), its system identifier when recorded, the
//      installation's app URLs in Access, Stock's recorded product source and
//      the test fixture's users.
//
// A target is never loaded, reset, reseeded or truncated by these tests. The
// file format is in docs/platform/phase-2b-handoff.md.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

export interface Target {
  schemaVersion: 1
  customerId: string
  /** The Stock app's origin: http://localhost:<port>. */
  appOrigin: string
  /** Access of the same installation: http://localhost:<port>. */
  accessOrigin: string
  productSource: 'rhino' | 'standalone'
  supabase: { workdir: string }
  ownership: { kind: 'rhino-stock' | 'brilliant-platform'; ownerFile: string }
  /** Optional NEXT_PUBLIC_BRAND_* values the app is built with. */
  brand?: Record<string, string>
}

/** A target that may not be used. `check` names what failed, never a secret. */
export class TargetRefused extends Error {
  readonly check: string
  constructor(check: string, message: string) {
    super(`target refused (${check}): ${message}`)
    this.name = 'TargetRefused'
    this.check = check
  }
}

const refuse = (check: string, message: string): never => {
  throw new TargetRefused(check, message)
}

const CUSTOMER_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const LOOPBACK_APP = /^http:\/\/localhost:([1-9]\d{3,4})$/
const BRAND_KEYS = [
  'NEXT_PUBLIC_BRAND_PROFILE',
  'NEXT_PUBLIC_BRAND_NAME',
  'NEXT_PUBLIC_BRAND_ORGANIZATION',
  'NEXT_PUBLIC_BRAND_LOGO',
  'NEXT_PUBLIC_BRAND_AUTH_BACKGROUND',
]
/** The users the read-only suites sign in as (tests/standalone/fixtures/test-data.sql). */
export const FIXTURE_USERS = ['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer', 'norole']

const exactKeys = (value: unknown, keys: string[], optional: string[], where: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse('file', `${where} must be an object`)
  const present = Object.entries(value as object).filter(([, v]) => v !== undefined).map(([key]) => key)
  const unknown = present.filter((key) => !keys.includes(key) && !optional.includes(key))
  if (unknown.length) refuse('file', `${where} has unknown fields: ${unknown.join(', ')}`)
  const missing = keys.filter((key) => !present.includes(key))
  if (missing.length) refuse('file', `${where} is missing: ${missing.join(', ')}`)
}

/** A real (not linked), absolute path of the given kind. */
function realPath(path: unknown, kind: 'file' | 'directory', check: string): string {
  if (typeof path !== 'string' || !isAbsolute(path)) return refuse(check, `${check} must be an absolute path`)
  let stat
  try {
    stat = lstatSync(path)
  } catch {
    return refuse(check, `${check} does not exist`)
  }
  if (stat.isSymbolicLink() || realpathSync(path) !== path) refuse(check, `${check} must not be or go through a link`)
  if (kind === 'file' ? !stat.isFile() : !stat.isDirectory()) refuse(check, `${check} must be a ${kind}`)
  return path
}

/** Parses and checks a target file; nothing is contacted. */
export function parseTarget(raw: unknown): Target {
  exactKeys(raw, ['schemaVersion', 'customerId', 'appOrigin', 'accessOrigin', 'productSource', 'supabase', 'ownership'], ['brand'], 'the target')
  const t = raw as Target
  if (t.schemaVersion !== 1) refuse('file', 'schemaVersion must be 1')
  if (typeof t.customerId !== 'string' || t.customerId.length < 3 || t.customerId.length > 40 || !CUSTOMER_ID.test(t.customerId)) {
    refuse('file', 'customerId must be a lowercase slug of 3-40 characters')
  }
  if (t.customerId === 'rhino') refuse('file', 'the rhino installation is never a test target')
  for (const name of ['appOrigin', 'accessOrigin'] as const) {
    if (typeof t[name] !== 'string' || !LOOPBACK_APP.test(t[name])) {
      refuse('file', `${name} must be http://localhost:<port>: remote targets are refused`)
    }
  }
  if (t.appOrigin === t.accessOrigin) refuse('file', 'appOrigin and accessOrigin must differ')
  if (t.productSource !== 'rhino' && t.productSource !== 'standalone') refuse('file', 'productSource must be rhino or standalone')
  exactKeys(t.supabase, ['workdir'], [], 'supabase')
  exactKeys(t.ownership, ['kind', 'ownerFile'], [], 'ownership')
  if (t.ownership.kind !== 'rhino-stock' && t.ownership.kind !== 'brilliant-platform') {
    refuse('file', 'ownership.kind must be rhino-stock or brilliant-platform')
  }
  if (t.brand !== undefined) {
    exactKeys(t.brand, [], BRAND_KEYS, 'brand')
    for (const value of Object.values(t.brand)) if (typeof value !== 'string') refuse('file', 'brand values must be strings')
  }
  return t
}

export function readTarget(file: string): Target {
  const path = realPath(file, 'file', 'targetFile')
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    refuse('file', 'the target file is not valid JSON')
  }
  return parseTarget(raw)
}

/** What verifyTarget reads, injectable for tests. Every call is read-only. */
export interface TargetIo {
  readFile(path: string): string
  fileMode(path: string): number
  inspect(container: string): unknown | null
  status(workdir: string): string
  /** One read-only query; returns its single text value. */
  query(dbUrl: string, sql: string): string
}

export const systemIo: TargetIo = {
  readFile: (path) => readFileSync(path, 'utf8'),
  fileMode: (path) => lstatSync(path).mode & 0o777,
  inspect(container) {
    try {
      return JSON.parse(execFileSync('docker', ['inspect', container], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))[0]
    } catch {
      return null
    }
  },
  status: (workdir) =>
    execFileSync('supabase', ['status', '--workdir', workdir, '-o', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
  query: (dbUrl, sql) =>
    execFileSync('psql', [dbUrl, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      // Belt and braces: the session itself refuses writes.
      env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=10000' },
    }).trim(),
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** project_id and the API and database ports of a Supabase config.toml. */
export function readConfig(toml: string): { project: string; apiPort: number; dbPort: number } {
  const project = /^project_id = "([a-z0-9][a-z0-9-]{2,62})"$/m.exec(toml)?.[1]
  const port = (section: string) => {
    const body = toml.split(/^\[/m).find((part) => part.startsWith(`${section}]`))
    const value = body && /^port = (\d{4,5})$/m.exec(body)?.[1]
    return value ? Number(value) : NaN
  }
  const apiPort = port('api')
  const dbPort = port('db')
  if (!project || !apiPort || !dbPort) refuse('workdir', 'supabase/config.toml has no project_id, [api] port or [db] port')
  return { project: project!, apiPort, dbPort }
}

interface Owner {
  project: string
  token: string
  marker: string
  system?: string
  container?: string
}

function readOwner(target: Target, workdir: string, config: ReturnType<typeof readConfig>, toml: string, io: TargetIo): Owner {
  const file = realPath(target.ownership.ownerFile, 'file', 'ownerFile')
  if ((io.fileMode(file) & 0o077) !== 0) refuse('owner', 'the owner file must be private (mode 600)')
  let o: Record<string, unknown>
  try {
    o = JSON.parse(io.readFile(file))
  } catch {
    return refuse('owner', 'the owner file is not valid JSON')
  }
  const token = o.token
  if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) refuse('owner', 'the owner record has no valid token')
  if (o.work !== workdir) refuse('owner', 'the owner record names another workdir')
  if (o.customer !== target.customerId) refuse('owner', 'the owner record names another customer')
  if (o.project !== config.project) refuse('owner', 'the owner record names another project')

  if (target.ownership.kind === 'rhino-stock') {
    if (o.schemaVersion !== 1 || o.kind !== 'rhino-stock') refuse('owner', 'not a rhino-stock owner record')
    if (!/^rhino-stock-1b-[a-z0-9-]+$/.test(config.project)) refuse('owner', 'not a rhino-stock test project')
    if (o.apiPort !== config.apiPort || o.dbPort !== config.dbPort) refuse('owner', 'the owner record names other ports')
    return { project: config.project, token: token as string, marker: `rhino-stock disposable ${config.project} ${token}` }
  }
  // The platform's record (brilliant-platform-database src/local.ts): ports
  // from its base, the config it wrote, its recorded system and container.
  if (!/^brilliant-1c-[a-f0-9]{8}-[a-f0-9]{12}$/.test(config.project)) refuse('owner', 'not a platform test project')
  if (typeof o.base !== 'number' || config.apiPort !== o.base + 1 || config.dbPort !== o.base + 2) {
    refuse('owner', 'the owner record names other ports')
  }
  if (o.config !== sha256(toml)) refuse('owner', 'supabase/config.toml changed since the platform wrote it')
  if (o.system !== undefined && (typeof o.system !== 'string' || !/^\d+$/.test(o.system))) refuse('owner', 'invalid system identifier')
  if (o.container !== undefined && (typeof o.container !== 'string' || !/^[a-f0-9]{64}$/.test(o.container))) {
    refuse('owner', 'invalid container id')
  }
  return {
    project: config.project,
    token: token as string,
    marker: `brilliant-platform-database disposable ${config.project} ${token}`,
    system: o.system as string | undefined,
    container: o.container as string | undefined,
  }
}

interface Container {
  Id: string
  Name: string
  State: { Running: boolean }
  Config: { Labels: Record<string, string> }
  HostConfig: { PortBindings: Record<string, { HostIp: string; HostPort: string }[] | undefined> }
}

function checkContainer(c: unknown, name: string, port: string, hostPort: number, workdir: string, project: string, id?: string) {
  const container = c as Container | null
  if (!container) return refuse('docker', `${name} is not running`)
  const bindings = container.HostConfig?.PortBindings?.[port]
  if (
    !container.State?.Running ||
    container.Name !== `/${name}` ||
    !/^[a-f0-9]{64}$/.test(container.Id) ||
    (id !== undefined && container.Id !== id) ||
    container.Config?.Labels?.['com.supabase.cli.project'] !== project ||
    container.Config?.Labels?.['com.supabase.cli.workdir'] !== workdir ||
    bindings?.length !== 1 ||
    bindings[0].HostPort !== String(hostPort) ||
    !['', '0.0.0.0', '127.0.0.1'].includes(bindings[0].HostIp)
  ) {
    refuse('docker', `${name}: identity, workdir label or port binding mismatch`)
  }
}

/**
 * Verifies a target, read-only, and returns its local Supabase endpoints.
 * Throws TargetRefused on the first problem.
 */
export function verifyTarget(target: Target, io: TargetIo = systemIo): { apiUrl: string; dbUrl: string; anonKey: string } {
  parseTarget(target)
  const workdir = realPath(target.supabase.workdir, 'directory', 'workdir')
  const configFile = realPath(join(workdir, 'supabase', 'config.toml'), 'file', 'workdir')
  const toml = io.readFile(configFile)
  const config = readConfig(toml)
  const owner = readOwner(target, workdir, config, toml, io)

  checkContainer(io.inspect(`supabase_db_${config.project}`), `supabase_db_${config.project}`, '5432/tcp', config.dbPort, workdir, config.project, owner.container)
  checkContainer(io.inspect(`supabase_kong_${config.project}`), `supabase_kong_${config.project}`, '8000/tcp', config.apiPort, workdir, config.project)

  let status: string
  try {
    status = io.status(workdir)
  } catch {
    return refuse('status', 'supabase status failed for the workdir')
  }
  const value = (name: string) => status.match(new RegExp(`^${name}="(.*)"$`, 'm'))?.[1]
  const apiUrl = value('API_URL')
  const dbUrl = value('DB_URL')
  const anonKey = value('ANON_KEY')
  if (apiUrl !== `http://127.0.0.1:${config.apiPort}`) refuse('status', 'the API is not this project’s, on 127.0.0.1')
  if (dbUrl !== `postgresql://postgres:postgres@127.0.0.1:${config.dbPort}/postgres`) {
    refuse('status', 'the database is not this project’s, on 127.0.0.1')
  }
  if (!anonKey) refuse('status', 'no anon key')

  const users = FIXTURE_USERS.map((role) => `'${role}@example.test'`).join(', ')
  let facts: Record<string, unknown>
  try {
    facts = JSON.parse(io.query(dbUrl!, `BEGIN READ ONLY;
      SELECT json_build_object(
        'readOnly', current_setting('transaction_read_only'),
        'db', current_database(),
        'sys', (SELECT system_identifier::text FROM pg_control_system()),
        'marker', shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database'),
        'stock', (SELECT url FROM public.connected_apps WHERE key = 'stock'),
        'access', (SELECT url FROM public.connected_apps WHERE key = 'access'),
        'source', (SELECT product_source FROM private.stock_module_state WHERE module = 'stock'),
        'users', (SELECT count(*) FROM auth.users WHERE email IN (${users})))::text;
      COMMIT;`).split('\n').find((line) => line.startsWith('{')) ?? '')
  } catch {
    return refuse('database', 'the read-only identity query failed (is Access and Stock installed?)')
  }
  if (facts.readOnly !== 'on') refuse('database', 'the identity query did not run read-only')
  if (facts.db !== 'postgres') refuse('database', 'unexpected database')
  if (facts.marker !== owner.marker) refuse('database', 'the database does not carry the owner’s marker')
  if (owner.system !== undefined && facts.sys !== owner.system) refuse('database', 'another database system than the owner recorded')
  if (facts.stock !== target.appOrigin) refuse('database', 'Access registers another Stock URL for this installation')
  if (facts.access !== target.accessOrigin) refuse('database', 'Access registers another Access URL for this installation')
  if (facts.source !== target.productSource) refuse('database', 'Stock is not installed with this product source')
  if (facts.users !== FIXTURE_USERS.length) refuse('database', 'the test users (<role>@example.test) are not all present')

  return { apiUrl: apiUrl!, dbUrl: dbUrl!, anonKey: anonKey! }
}

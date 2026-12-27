// The pre-provisioned target check (target.ts), without Docker or a database:
// every outside read goes through an injected TargetIo, and the checks must
// refuse absent or mismatched ownership evidence before anything is queried
// beyond the read-only identity query. `npm test` runs it.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { FIXTURE_USERS, TargetRefused, parseTarget, verifyTarget, type Target, type TargetIo } from './target.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'stock-target-test-')))
after(() => rmSync(root, { recursive: true, force: true }))

const TOKEN = 'ab'.repeat(24)
const toml = (project: string, api: number, db: number) =>
  `project_id = "${project}"\n\n[api]\nenabled = true\nport = ${api}\n\n[db]\nport = ${db}\n`

interface World {
  target: Target
  owner: Record<string, unknown>
  facts: Record<string, unknown>
  containers: Record<string, unknown>
  status: string
  queries: string[]
}

let counter = 0
/** A complete, valid rhino-stock target, and the world it lives in. */
function world(kind: 'rhino-stock' | 'brilliant-platform' = 'rhino-stock'): World {
  const work = join(root, `w${++counter}`)
  mkdirSync(join(work, 'supabase'), { recursive: true })
  const project = kind === 'rhino-stock' ? 'rhino-stock-1b-p2b-customer-b' : 'brilliant-1c-0123abcd-0123456789ab'
  const [api, db] = kind === 'rhino-stock' ? [59721, 59722] : [61231, 61232]
  const config = toml(project, api, db)
  writeFileSync(join(work, 'supabase', 'config.toml'), config)
  const ownerFile = join(work, 'owner.json')
  const owner: Record<string, unknown> = kind === 'rhino-stock'
    ? { schemaVersion: 1, kind, project, customer: 'customer-b', work, apiPort: api, dbPort: db, token: TOKEN }
    : { project, customer: 'customer-b', work, base: api - 1, token: TOKEN, config: createHash('sha256').update(config).digest('hex'),
        signing: 'x', system: '7400000000000000001', container: 'c'.repeat(64) }
  writeFileSync(ownerFile, JSON.stringify(owner), { mode: 0o600 })
  const container = (name: string, port: string, hostPort: number, id: string) => ({
    Id: id, Name: `/${name}`, State: { Running: true },
    Config: { Labels: { 'com.supabase.cli.project': project, 'com.supabase.cli.workdir': work } },
    HostConfig: { PortBindings: { [port]: [{ HostIp: '', HostPort: String(hostPort) }] } },
  })
  const marker = `${kind === 'rhino-stock' ? 'rhino-stock' : 'brilliant-platform-database'} disposable ${project} ${TOKEN}`
  return {
    target: {
      schemaVersion: 1, customerId: 'customer-b', appOrigin: 'http://localhost:3202', accessOrigin: 'http://localhost:3302',
      productSource: 'standalone', supabase: { workdir: work }, ownership: { kind, ownerFile },
    },
    owner,
    facts: { readOnly: 'on', db: 'postgres', sys: '7400000000000000001', marker, stock: 'http://localhost:3202',
      access: 'http://localhost:3302', source: 'standalone', users: FIXTURE_USERS.length },
    containers: {
      [`supabase_db_${project}`]: container(`supabase_db_${project}`, '5432/tcp', db, 'c'.repeat(64)),
      [`supabase_kong_${project}`]: container(`supabase_kong_${project}`, '8000/tcp', api, 'd'.repeat(64)),
    },
    status: `API_URL="http://127.0.0.1:${api}"\nDB_URL="postgresql://postgres:postgres@127.0.0.1:${db}/postgres"\nANON_KEY="synthetic-anon"\n`,
    queries: [],
  }
}

const io = (w: World): TargetIo => ({
  readFile: (path) => (path === w.target.ownership.ownerFile ? JSON.stringify(w.owner) : readFileSync(path, 'utf8')),
  fileMode: (path) => lstatSync(path).mode & 0o777,
  inspect: (name) => w.containers[name] ?? null,
  status: () => w.status,
  query: (_url, sql) => {
    w.queries.push(sql)
    return JSON.stringify(w.facts)
  },
})

const refused = (w: World, check: string, pattern?: RegExp) =>
  assert.throws(() => verifyTarget(w.target, io(w)), (error: unknown) => {
    assert.ok(error instanceof TargetRefused, String(error))
    assert.equal(error.check, check, error.message)
    if (pattern) assert.match(error.message, pattern)
    assert.doesNotMatch(error.message, new RegExp(TOKEN), 'never prints the token')
    assert.doesNotMatch(error.message, /synthetic-anon/, 'never prints a key')
    return true
  })

test('a complete rhino-stock target is accepted, with one read-only query', () => {
  const w = world()
  assert.deepEqual(verifyTarget(w.target, io(w)), {
    apiUrl: 'http://127.0.0.1:59721', dbUrl: 'postgresql://postgres:postgres@127.0.0.1:59722/postgres', anonKey: 'synthetic-anon',
  })
  assert.equal(w.queries.length, 1)
  assert.match(w.queries[0], /^BEGIN READ ONLY;/)
  assert.doesNotMatch(w.queries[0], /\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|COMMENT ON|GRANT)\b/i)
})

test('a complete platform target is accepted', () => {
  const w = world('brilliant-platform')
  assert.equal(verifyTarget(w.target, io(w)).apiUrl, 'http://127.0.0.1:61231')
})

test('the target file: incomplete, unknown fields, remote or Rhino targets are refused', () => {
  const base = world().target
  const bad: [unknown, RegExp][] = [
    [{ ...base, appOrigin: undefined }, /missing: appOrigin/],
    [{ ...base, extra: 1 }, /unknown fields: extra/],
    [{ ...base, schemaVersion: 2 }, /schemaVersion/],
    [{ ...base, appOrigin: 'https://stock.customer-b.example' }, /remote targets are refused/],
    [{ ...base, appOrigin: 'http://127.0.0.1:3202' }, /remote targets are refused/],
    [{ ...base, accessOrigin: 'http://localhost:3202' }, /must differ/],
    [{ ...base, customerId: 'rhino' }, /rhino installation is never a test target/],
    [{ ...base, customerId: 'Customer B' }, /customerId/],
    [{ ...base, productSource: 'code' }, /productSource/],
    [{ ...base, ownership: { kind: 'someone', ownerFile: '/x' } }, /ownership.kind/],
    [{ ...base, brand: { SUPABASE_SERVICE_ROLE_KEY: 'x' } }, /unknown fields/],
  ]
  for (const [raw, pattern] of bad) {
    assert.throws(() => parseTarget(raw), (error: unknown) => error instanceof TargetRefused && pattern.test(error.message), String(pattern))
  }
})

test('no owner record, or one that is readable by others, is refused before any query', () => {
  const w = world()
  w.target = { ...w.target, ownership: { ...w.target.ownership, ownerFile: join(root, 'absent.json') } }
  refused(w, 'ownerFile', /does not exist/)
  assert.equal(w.queries.length, 0)

  const open = world()
  chmodSync(open.target.ownership.ownerFile, 0o644)
  refused(open, 'owner', /private/)
  assert.equal(open.queries.length, 0)
})

test('an owner record for another workdir, customer, project or ports is refused', () => {
  for (const [field, value] of [['work', '/elsewhere'], ['customer', 'customer-a'], ['project', 'rhino-stock-1b-other'], ['apiPort', 1], ['token', 'short']] as const) {
    const w = world()
    w.owner[field] = value
    refused(w, 'owner')
    assert.equal(w.queries.length, 0, field)
  }
})

test('a workdir that is a link, or relative, is refused', () => {
  const w = world()
  const link = join(root, `link${counter}`)
  symlinkSync(w.target.supabase.workdir, link)
  w.target = { ...w.target, supabase: { workdir: link } }
  refused(w, 'workdir', /link/)
  const relative = world()
  relative.target = { ...relative.target, supabase: { workdir: 'tests/standalone/customer-b' } }
  refused(relative, 'workdir', /absolute/)
})

test('containers: missing, another workdir, another port or another container id is refused before any query', () => {
  const cases: ((w: World) => void)[] = [
    (w) => { w.containers = {} },
    (w) => { (Object.values(w.containers)[0] as { Config: { Labels: Record<string, string> } }).Config.Labels['com.supabase.cli.workdir'] = '/other' },
    (w) => { (Object.values(w.containers)[0] as { HostConfig: { PortBindings: Record<string, { HostPort: string }[]> } }).HostConfig.PortBindings['5432/tcp'][0].HostPort = '5432' },
    (w) => { (Object.values(w.containers)[1] as { Config: { Labels: Record<string, string> } }).Config.Labels['com.supabase.cli.project'] = 'x' },
    (w) => { (Object.values(w.containers)[0] as { State: { Running: boolean } }).State.Running = false },
  ]
  for (const damage of cases) {
    const w = world()
    damage(w)
    refused(w, 'docker')
    assert.equal(w.queries.length, 0)
  }
  const platform = world('brilliant-platform')
  platform.owner.container = 'e'.repeat(64)
  refused(platform, 'docker')
})

test('supabase status that names another address or port is refused', () => {
  const w = world()
  w.status = w.status.replace('127.0.0.1:59721', 'db.example.supabase.co')
  refused(w, 'status')
  const v = world()
  v.status = v.status.replace('127.0.0.1:59722', '127.0.0.1:5432')
  refused(v, 'status')
  assert.equal(v.queries.length, 0)
})

test('inside the database: no marker, another marker, other URLs, source or users are refused', () => {
  const cases: [string, unknown][] = [
    ['marker', null],
    ['marker', `rhino-stock disposable rhino-stock-1b-p2b-customer-b ${'cd'.repeat(24)}`],
    ['stock', 'http://localhost:3201'],
    ['access', 'https://app.rhinoautoglass.mx'],
    ['source', 'rhino'],
    ['users', 3],
    ['readOnly', 'off'],
  ]
  for (const [fact, value] of cases) {
    const w = world()
    w.facts[fact] = value
    refused(w, 'database')
  }
  const platform = world('brilliant-platform')
  platform.facts.sys = '1'
  refused(platform, 'database', /system/)
})

test('a platform config that changed since it was written is refused', () => {
  const w = world('brilliant-platform')
  writeFileSync(join(w.target.supabase.workdir, 'supabase', 'config.toml'), toml('brilliant-1c-0123abcd-0123456789ab', 61231, 61232) + '# edited\n')
  refused(w, 'owner', /changed/)
})

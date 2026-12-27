// Real `next build`s with synthetic settings: a privileged key in a public
// setting must stop the build before it writes anything a browser could get,
// and valid public settings must still build.
//
//   npm run test:builds
//
// Runs in a temporary copy of this checkout's files that git does not ignore,
// so no .env file is there, with only the variables given here. Nothing is
// contacted. Each case has its own build directory. Keys are made at run time
// (tests/app/keys.ts) and never printed.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { hostedAnonKey, localAnonKey, publishableKey, secretKeyMarker, syntheticJwt } from '../app/keys.ts'
import { assertOnlyOwn, filesUnder } from '../app/artifacts.ts'

const root = resolve(import.meta.dirname, '../..')
const REF = { a: 'aaaaaaaaaaaaaaaaaaaa', b: 'bbbbbbbbbbbbbbbbbbbb', rhino: 'cccccccccccccccccccc' }
const hosted = (ref: string) => `https://${ref}.supabase.co`

const local = (customer: string, app: number, access: number) => ({
  NEXT_PUBLIC_CUSTOMER_ID: customer,
  NEXT_PUBLIC_SITE_URL: `http://localhost:${app}`,
  NEXT_PUBLIC_STOCK_URL: `http://localhost:${app}`,
  NEXT_PUBLIC_ACCESS_URL: `http://localhost:${access}`,
})
const online = {
  NEXT_PUBLIC_CUSTOMER_ID: 'customer-a',
  NEXT_PUBLIC_SITE_URL: 'https://stock.customer-a.example',
  NEXT_PUBLIC_STOCK_URL: 'https://stock.customer-a.example',
  NEXT_PUBLIC_ACCESS_URL: 'https://access.customer-a.example',
}
const project = (url: string, key: string) => ({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key })

interface Case { name: string; env: Record<string, string>; refuse?: string }
const service = syntheticJwt({ iss: 'supabase', ref: REF.a, role: 'service_role', iat: 1, exp: 4102444800 })
const REFUSED: Case[] = [
  { name: 'secret-key', env: { ...online, ...project(hosted(REF.a), secretKeyMarker()) }, refuse: 'NEXT_PUBLIC_SUPABASE_ANON_KEY' },
  { name: 'service-role', env: { ...online, ...project(hosted(REF.a), service) }, refuse: 'NEXT_PUBLIC_SUPABASE_ANON_KEY' },
  { name: 'secret-as-brand', env: { ...online, ...project(hosted(REF.a), hostedAnonKey(REF.a)), NEXT_PUBLIC_BRAND_PROFILE: secretKeyMarker() }, refuse: 'NEXT_PUBLIC_BRAND_PROFILE' },
  { name: 'other-project', env: { ...online, ...project(hosted(REF.a), hostedAnonKey(REF.b)) }, refuse: 'NEXT_PUBLIC_SUPABASE_ANON_KEY' },
  { name: 'local-app-hosted-project', env: { ...local('customer-a', 3201, 3301), ...project(hosted(REF.a), hostedAnonKey(REF.a)) }, refuse: 'NEXT_PUBLIC_SUPABASE_URL' },
]
const ACCEPTED: Case[] = [
  // Its products are Rhino-compatible: a database choice the build never sees.
  { name: 'customer-a', env: { ...local('customer-a', 3201, 3301), ...project('http://127.0.0.1:59911', localAnonKey()), NEXT_PUBLIC_BRAND_NAME: 'Alfa' } },
  { name: 'customer-b', env: { ...local('customer-b', 3202, 3302), ...project('http://127.0.0.1:59921', localAnonKey()) } },
  { name: 'rhino', env: {
    NEXT_PUBLIC_CUSTOMER_ID: 'rhino', NEXT_PUBLIC_AUTH_COOKIE_MODE: 'rhino-legacy', NEXT_PUBLIC_BRAND_PROFILE: 'rhino',
    NEXT_PUBLIC_STOCK_URL: 'https://stock.app.rhinoautoglass.mx', ...project(hosted(REF.rhino), hostedAnonKey(REF.rhino)) } },
  { name: 'hosted', env: { ...online, ...project(hosted(REF.b), publishableKey()) } },
]
const keyOf = (c: Case) => c.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
/** Every text that would give a key away: whole, and a JWT's claims and signature. */
const traces = (c: Case) => [keyOf(c), c.env.NEXT_PUBLIC_BRAND_PROFILE ?? ''].filter((v) => v.length > 20)
  .flatMap((v) => (v.startsWith('eyJ') ? [v, ...v.split('.').slice(1)] : [v]))

const work = mkdtempSync(join(tmpdir(), 'stock-builds-'))
process.on('exit', () => rmSync(work, { recursive: true, force: true }))
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))

const listed = execFileSync('git', ['ls-files', '-coz', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
for (const file of listed.split('\0').filter((name) => name && existsSync(join(root, name)))) {
  mkdirSync(dirname(join(work, file)), { recursive: true })
  copyFileSync(join(root, file), join(work, file))
}
assert.deepEqual(readdirSync(work).filter((name) => name.startsWith('.env')), [], 'no env file in the copy')
// A clone where the filesystem can (instant); Turbopack refuses a link out of the project.
execFileSync('cp', [process.platform === 'darwin' ? '-cR' : '-R', join(root, 'node_modules'), join(work, 'node_modules')])
execFileSync('node', ['scripts/copy-wasm.mjs'], { cwd: work })

async function build(c: Case) {
  const instance = `build-${c.name}`
  const dir = join(work, '.stock-test', instance)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
    extends: '../../tsconfig.json',
    include: ['../../next-env.d.ts', '../../src/**/*.ts', '../../src/**/*.tsx'],
    exclude: ['../../node_modules', '../../.stock-test'],
  }))
  const started = Date.now()
  let output = ''
  const status = await new Promise<number | null>((done, fail) => {
    const child = spawn('node_modules/.bin/next', ['build'], {
      cwd: work,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
        STOCK_DIST_DIR: `.stock-test/${instance}/next`, ...c.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.on('error', fail)
    child.on('close', done)
  })
  return { status, output, dist: join(dir, 'next'), seconds: Math.round((Date.now() - started) / 1000) }
}

let failures = 0
async function check(c: Case, verify: (result: Awaited<ReturnType<typeof build>>) => void) {
  const result = await build(c)
  try {
    verify(result)
    console.log(`ok   ${c.name}: ${c.refuse ? `refused, exit ${result.status}, no browser files, no trace of the key` : 'built, own settings only'} (${result.seconds} s)`)
  } catch (error) {
    failures++
    let text = `${(error as Error).message}\n${result.output.split('\n').slice(-25).join('\n')}`
    for (const trace of traces(c)) text = text.replaceAll(trace, '[redacted]')
    console.log(`FAIL ${c.name} (${result.seconds} s): ${text}`)
  }
}

const refused = (c: Case) => check(c, ({ status, output, dist }) => {
  assert.ok(status !== 0 && status !== null, `exit status ${status}`)
  assert.ok(output.includes(`${c.refuse}: `), 'the output does not name the setting')
  assert.ok(!existsSync(join(dist, 'static')), 'browser files were written')
  assert.ok(!existsSync(join(dist, 'BUILD_ID')), 'a finished build was written')
  // Everything it did write, caches and traces included.
  const written = existsSync(dist) && readdirSync(dist).length > 0 ? filesUnder(dist).map((file) => readFileSync(file)) : []
  for (const trace of traces(c)) {
    assert.ok(!output.includes(trace), 'the output shows the key')
    assert.ok(!written.some((content) => content.includes(trace)), 'a written file holds the key')
  }
})
const accepted = (c: Case) => check(c, ({ status, dist }) => {
  assert.equal(status, 0, `exit status ${status}`)
  const others = [...REFUSED, ...ACCEPTED].filter((other) => other !== c)
  assertOnlyOwn(
    dist,
    { 'Supabase URL': c.env.NEXT_PUBLIC_SUPABASE_URL, key: keyOf(c) },
    Object.fromEntries(others.map((other) => [`key of ${other.name}`, keyOf(other)])),
  )
})

// Refusals stop at the configuration. Full builds use every core: two at a time.
await Promise.all(REFUSED.map(refused))
const queue = [...ACCEPTED]
await Promise.all([1, 2].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await accepted(next)
}))
console.log(`${REFUSED.length + ACCEPTED.length - failures}/${REFUSED.length + ACCEPTED.length} builds as expected`)
process.exitCode = failures ? 1 : 0

// Two customers, two installations: customer A (Access + Stock + Rhino-compatible
// products) and customer B (Access + Stock + standalone products, no Rhino Code).
// Same emails, same product codes, same rack names, same piece numbers; nothing
// crosses. Run by tests/standalone/isolation/run.sh, which starts the app wired
// to one customer at a time (ISOLATION_PHASE=a, then b) and then checks both
// databases (ISOLATION_PHASE=final). Real sign-ins, real API requests.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { createServerClient } from '@supabase/ssr'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui/server'

const APP = 'http://localhost:3100'
const PHASE = process.env.ISOLATION_PHASE
const RQ = '10000000-0000-4000-8000-000000000001' // RQ00003GT in both customers
const RS = '10000000-0000-4000-8000-000000000003' // RS00170GT in both customers
const ACTOR = { editor: '00000000-0000-4000-8000-000000000003', admin: '00000000-0000-4000-8000-000000000002' }

type Customer = 'a' | 'b'
const stacks = new Map<Customer, Record<string, string>>()
function stack(customer: Customer) {
  if (!stacks.has(customer)) {
    const env = execFileSync('supabase', ['status', '-o', 'env'], {
      cwd: `tests/standalone/customer-${customer}`, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    })
    const value = (name: string) => env.match(new RegExp(`^${name}="(.*)"$`, 'm'))![1]
    const found = { api: value('API_URL'), db: value('DB_URL'), anon: value('ANON_KEY') }
    for (const url of [found.api, found.db]) assert.match(url, /^(http|postgresql):\/\/([^@/]*@)?127\.0\.0\.1:\d+/)
    stacks.set(customer, found)
  }
  return stacks.get(customer)!
}
const sql = (customer: Customer, query: string) =>
  execFileSync('psql', [stack(customer).db, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8' }).trim()

/** Signs in at the customer's own Auth; the cookies the app would set. */
async function cookies(customer: Customer, role: string) {
  const jar = new Map<string, string>()
  const { api, anon } = stack(customer)
  const supabase = createServerClient(api, anon, {
    cookieOptions: getAuthCookieOptions('localhost:3100'),
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (set) => set.forEach(({ name, value }) => jar.set(name, value)),
    },
  })
  const { error } = await supabase.auth.signInWithPassword({ email: `${role}@example.test`, password: 'local-only-pw' })
  if (error) throw error
  await new Promise((resolve) => setTimeout(resolve, 50))
  return [...jar].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; ')
}
const call = (cookie: string, path: string, body?: unknown) =>
  fetch(APP + path, {
    redirect: 'manual',
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const codes = async (cookie: string, q: string) => {
  const response = await call(cookie, `/api/inventory/search?q=${encodeURIComponent(q)}`)
  assert.equal(response.status, 200)
  return (await response.json()).results.map(({ code }: { code: string }) => code)
}
const print = async (cookie: string, actor: string, product: string, quantity: number) => {
  const response = await call(cookie, '/api/labels', { actor_id: actor, product_code_id: product, quantity, batch_id: randomUUID() })
  return { status: response.status, ids: response.status === 201 ? (await response.json()).pieces.map(({ id }: { id: number }) => id) : [] }
}
const rejected = async (cookie: string, path: string) => {
  const response = await call(cookie, path)
  assert.ok([401, 307].includes(response.status), `${path} answered ${response.status} to the other customer's session`)
  assert.equal((await response.text()).includes('RQ00003GT') || false, false)
}

if (PHASE === 'a') {
  test('A: its own products, through the Rhino-compatible source', async () => {
    const editor = await cookies('a', 'editor')
    assert.deepEqual(await codes(editor, 'A-ONLY'), ['A-ONLY-1'])
    assert.deepEqual(await codes(editor, 'B-ONLY'), [], 'B\'s product is not here')
    assert.deepEqual(await codes(editor, 'RQ0000'), ['RQ00003GT'])
  })

  test('A: labels 1 and 2 are RQ00003GT; label 1 goes into rack A14', async () => {
    const editor = await cookies('a', 'editor')
    assert.deepEqual(await print(editor, ACTOR.editor, RQ, 2), { status: 201, ids: [1, 2] })
    const scan = await call(editor, '/api/pieces/in', { actor_id: ACTOR.editor, piece_id: 1, rack: 'a14', scan_id: randomUUID() })
    assert.equal((await scan.json()).result, 'added')
    const { piece, last } = await (await call(editor, '/api/pieces/1')).json()
    assert.equal(`${piece.etiquetado}@${piece.ubicacion}/${last.action}`, 'RQ00003GT@A14/scanned_in')
  })

  test('A: an explicit denial stops A\'s admin from printing', async () => {
    assert.equal((await print(await cookies('a', 'admin'), ACTOR.admin, RQ, 1)).status, 403)
  })

  test('A: a session from customer B is not a session here', async () => {
    const fromB = await cookies('b', 'editor')
    await rejected(fromB, '/api/inventory/search?q=RQ')
    await rejected(fromB, '/api/pieces/1')
    const pageResponse = await call(fromB, '/racks')
    assert.equal(pageResponse.status, 307)
    assert.match(pageResponse.headers.get('location') ?? '', /\/login/)
  })
}

if (PHASE === 'b') {
  test('B: its own products, from its own product table', async () => {
    const editor = await cookies('b', 'editor')
    assert.deepEqual(await codes(editor, 'B-ONLY'), ['B-ONLY-1'])
    assert.deepEqual(await codes(editor, 'A-ONLY'), [], 'A\'s product is not here')
    assert.deepEqual(await codes(editor, 'RQ0000'), ['RQ00003GT'])
    assert.deepEqual(await codes(editor, '000'), ['000123'])
  })

  test('B: the same label numbers, other pieces', async () => {
    const editor = await cookies('b', 'editor')
    assert.deepEqual(await print(editor, ACTOR.editor, RS, 3), { status: 201, ids: [1, 2, 3] })
    const { piece, last } = await (await call(editor, '/api/pieces/1')).json()
    assert.equal(`${piece.etiquetado}/${piece.status}/${piece.ubicacion}/${last.action}`, 'RS00170GT/printed/null/printed')
  })

  test('B: A\'s denial does not reach B\'s admin', async () => {
    assert.deepEqual(await print(await cookies('b', 'admin'), ACTOR.admin, RS, 1), { status: 201, ids: [4] })
  })

  test('B: a session from customer A is not a session here', async () => {
    const fromA = await cookies('a', 'editor')
    await rejected(fromA, '/api/inventory/search?q=RQ')
    await rejected(fromA, '/api/pieces/1')
  })
}

if (PHASE === 'final') {
  test('each database holds only its own customer\'s work', () => {
    assert.equal(sql('a', `SELECT string_agg(id || ':' || etiquetado || ':' || status || ':' || coalesce(ubicacion, '-'), ' ' ORDER BY id) FROM public.stock_pieces`),
      '1:RQ00003GT:in_rack:A14 2:RQ00003GT:printed:-')
    assert.equal(sql('b', `SELECT string_agg(id || ':' || etiquetado || ':' || status || ':' || created_by, ' ' ORDER BY id) FROM public.stock_pieces`),
      '1:RS00170GT:printed:editor@example.test 2:RS00170GT:printed:editor@example.test 3:RS00170GT:printed:editor@example.test 4:RS00170GT:printed:admin@example.test')
    assert.equal(sql('a', `SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events`), 'printed,printed,scanned_in')
    assert.equal(sql('b', `SELECT count(*) FILTER (WHERE action = 'scanned_in') || '/' || count(*) FROM public.stock_piece_events`), '0/4')
  })

  test('permissions and registration are per installation', () => {
    assert.equal(sql('a', 'SELECT count(*) FROM public.user_permissions WHERE NOT granted'), '1')
    assert.equal(sql('b', 'SELECT count(*) FROM public.user_permissions'), '0')
    assert.equal(sql('a', `SELECT url FROM public.connected_apps WHERE key = 'stock'`), 'http://localhost:3201')
    assert.equal(sql('b', `SELECT url FROM public.connected_apps WHERE key = 'stock'`), 'http://localhost:3202')
    assert.equal(sql('a', 'SELECT count(*) FROM auth.users'), sql('b', 'SELECT count(*) FROM auth.users'), 'same people, by email')
    assert.notEqual(
      sql('a', `SELECT encrypted_password FROM auth.users WHERE email = 'editor@example.test'`),
      sql('b', `SELECT encrypted_password FROM auth.users WHERE email = 'editor@example.test'`),
      'separate accounts, separately hashed')
  })

  test('product sources: A reads product_codes, B has no Rhino Code at all', () => {
    assert.equal(sql('a', `SELECT product_source FROM private.stock_module_state`), 'rhino')
    assert.equal(sql('b', `SELECT product_source FROM private.stock_module_state`), 'standalone')
    assert.equal(sql('a', `SELECT to_regclass('public.stock_products') IS NULL`), 't')
    assert.equal(sql('b', `SELECT to_regclass('public.product_codes') IS NULL`), 't')
    assert.equal(sql('b', `SELECT count(*) FROM pg_proc WHERE prosrc ~* 'product_codes|rhinoautoglass|code\\.app'`), '0')
  })

  test('the two installations sign their sessions with different keys', () => {
    const kid = (customer: Customer) =>
      execFileSync('curl', ['-fs', `${stack(customer).api}/auth/v1/.well-known/jwks.json`], { encoding: 'utf8' })
    const a = JSON.parse(kid('a')).keys.map(({ kid }: { kid: string }) => kid)
    const b = JSON.parse(kid('b')).keys.map(({ kid }: { kid: string }) => kid)
    assert.ok(a.length > 0 && b.length > 0)
    assert.deepEqual(a.filter((id: string) => b.includes(id)), [])
  })
}

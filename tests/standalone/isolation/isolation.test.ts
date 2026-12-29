// Two customers, two installations, running AT THE SAME TIME from one
// checkout: customer A (Access + Stock + Rhino-compatible products, "Alfa"
// brand) on http://localhost:3201 and customer B (Access + Stock + standalone
// products, neutral brand) on http://localhost:3202, each with its own build
// directory, settings, Supabase project and session cookies. Same emails, same
// product codes, same rack names, same piece numbers; nothing crosses.
//
// Run by tests/standalone/isolation/run.sh, which builds both databases, starts
// both apps and runs ISOLATION_PHASE=both, then the browser check
// (scan.spec.ts), stops both apps, then ISOLATION_PHASE=final on both databases
// and both build outputs. Real sign-ins, real requests; every address is on
// this computer.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServerClient } from '@supabase/ssr'
import { assertOnlyOwn, EMITTED } from '../../app/artifacts.ts'
import { cookieOptions, stackInstance, type TestInstance } from '../../app/instance.ts'
import { workbook } from '../../../scripts/xlsx-writer.ts'
import { labelUrl, readScannedCode } from '../../../src/app/lib/pieces/qr.ts'

const PHASE = process.env.ISOLATION_PHASE
const RQ = '10000000-0000-4000-8000-000000000001' // RQ00003GT in both customers
const RS = '10000000-0000-4000-8000-000000000003' // RS00170GT in both customers
const ACTOR = { editor: '00000000-0000-4000-8000-000000000003', admin: '00000000-0000-4000-8000-000000000002' }

type Customer = 'a' | 'b'
const instances = new Map<Customer, TestInstance>()
function customer(c: Customer): TestInstance {
  if (!instances.has(c)) instances.set(c, stackInstance(`tests/standalone/customer-${c}`))
  return instances.get(c)!
}
const other = (c: Customer): Customer => (c === 'a' ? 'b' : 'a')
const sql = (c: Customer, query: string) =>
  execFileSync('psql', [customer(c).supabase.dbUrl, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8' }).trim()

/** Signs in at the customer's own Auth; the cookies its app would set. */
async function cookieJar(c: Customer, role: string) {
  const jar = new Map<string, string>()
  const { apiUrl, anonKey } = customer(c).supabase
  const supabase = createServerClient(apiUrl, anonKey, {
    cookieOptions: cookieOptions(customer(c)),
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (set) => set.forEach(({ name, value }) => jar.set(name, value)),
    },
  })
  const { error } = await supabase.auth.signInWithPassword({ email: `${role}@example.test`, password: 'local-only-pw' })
  if (error) throw error
  await new Promise((resolve) => setTimeout(resolve, 50))
  return jar
}
const header = (jar: Map<string, string>) => [...jar].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; ')
const cookies = async (c: Customer, role: string) => header(await cookieJar(c, role))

const call = (c: Customer, cookie: string, path: string, body?: unknown) =>
  fetch(customer(c).appOrigin + path, {
    redirect: 'manual',
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const codes = async (c: Customer, cookie: string, q: string) => {
  const response = await call(c, cookie, `/api/inventory/search?q=${encodeURIComponent(q)}`)
  assert.equal(response.status, 200)
  return (await response.json()).results.map(({ code }: { code: string }) => code)
}
const print = async (c: Customer, cookie: string, actor: string, product: string, quantity: number) => {
  const response = await call(c, cookie, '/api/labels', { actor_id: actor, product_code_id: product, quantity, batch_id: randomUUID() })
  return { status: response.status, ids: response.status === 201 ? (await response.json()).pieces.map(({ id }: { id: number }) => id) : [] }
}
const rejected = async (c: Customer, cookie: string, path: string) => {
  const response = await call(c, cookie, path)
  assert.ok([401, 307].includes(response.status), `${path} answered ${response.status} to the other customer's session`)
  assert.equal((await response.text()).includes('RQ00003GT'), false)
}
/** A GET to a customer's app with a Host header of our choosing. */
const withHost = (c: Customer, path: string, host: string) =>
  new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port: customer(c).port, path, headers: { host } }, (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    }).on('error', reject).end()
  })

if (PHASE === 'both') {
  test('A and B run side by side, each with its own settings and build directory', async () => {
    const [a, b] = [customer('a'), customer('b')]
    assert.notEqual(a.appOrigin, b.appOrigin)
    assert.notEqual(a.supabase.apiUrl, b.supabase.apiUrl)
    assert.deepEqual([a.installation.customerId, b.installation.customerId], ['customer-a', 'customer-b'])
    assert.deepEqual([a.branding.productName, b.branding.productName], ['Alfa Stock', 'Stock'])
    const [pageA, pageB] = await Promise.all([fetch(`${a.appOrigin}/login`), fetch(`${b.appOrigin}/login`)])
    assert.equal(pageA.status, 200)
    assert.equal(pageB.status, 200)
    const [htmlA, htmlB] = await Promise.all([pageA.text(), pageB.text()])
    assert.ok(htmlA.includes(`<title>${a.branding.title}</title>`), 'A has its own title')
    assert.ok(htmlB.includes(`<title>${b.branding.title}</title>`), 'B has its own title')
    assert.equal(htmlB.includes('Alfa'), false, 'nothing of A in B')
    assert.equal(htmlA.includes('Rhino') || htmlB.includes('Rhino'), false, 'a Rhino-compatible catalog does not mean Rhino branding')
    for (const instance of [a, b]) assert.ok(existsSync(`.stock-test/${instance.name}/next`), `${instance.name} builds into its own directory`)
  })

  test('A: its own products, through the Rhino-compatible source', async () => {
    const editor = await cookies('a', 'editor')
    assert.deepEqual(await codes('a', editor, 'A-ONLY'), ['A-ONLY-1'])
    assert.deepEqual(await codes('a', editor, 'B-ONLY'), [], 'B\'s product is not here')
    assert.deepEqual(await codes('a', editor, 'RQ0000'), ['RQ00003GT'])
  })

  test('B: its own products, from its own product table; leading zeros kept', async () => {
    const editor = await cookies('b', 'editor')
    assert.deepEqual(await codes('b', editor, 'B-ONLY'), ['B-ONLY-1'])
    assert.deepEqual(await codes('b', editor, 'A-ONLY'), [], 'A\'s product is not here')
    assert.deepEqual(await codes('b', editor, 'RQ0000'), ['RQ00003GT'])
    assert.deepEqual(await codes('b', editor, '000'), ['000123'])
  })

  test('the same label numbers, other pieces, at the same time', async () => {
    const [editorA, editorB] = await Promise.all([cookies('a', 'editor'), cookies('b', 'editor')])
    const [printedA, printedB] = await Promise.all([
      print('a', editorA, ACTOR.editor, RQ, 2),
      print('b', editorB, ACTOR.editor, RS, 3),
    ])
    assert.deepEqual(printedA, { status: 201, ids: [1, 2] })
    assert.deepEqual(printedB, { status: 201, ids: [1, 2, 3] })
    const scan = await call('a', editorA, '/api/pieces/in', { actor_id: ACTOR.editor, piece_id: 1, rack: 'a14', scan_id: randomUUID() })
    assert.equal((await scan.json()).result, 'added')
    const [one, two] = await Promise.all([call('a', editorA, '/api/pieces/1'), call('b', editorB, '/api/pieces/1')])
    const [{ piece: pa, last: la }, { piece: pb, last: lb }] = await Promise.all([one.json(), two.json()])
    assert.equal(`${pa.etiquetado}@${pa.ubicacion}/${la.action}`, 'RQ00003GT@A14/scanned_in')
    assert.equal(`${pb.etiquetado}/${pb.status}/${pb.ubicacion}/${lb.action}`, 'RS00170GT/printed/null/printed')
    // The piece page of each app shows its own piece 1.
    const [pageA, pageB] = await Promise.all([call('a', editorA, '/p/1'), call('b', editorB, '/p/1')])
    const [htmlA, htmlB] = await Promise.all([pageA.text(), pageB.text()])
    assert.ok(htmlA.includes('RQ00003GT') && !htmlA.includes('RS00170GT'))
    assert.ok(htmlB.includes('RS00170GT') && !htmlB.includes('RQ00003GT'))
  })

  test('each installation prints its own origin on the labels, and reads only its own', () => {
    const [a, b] = [customer('a'), customer('b')]
    assert.equal(labelUrl(1, a.installation), 'http://localhost:3201/p/1')
    assert.equal(labelUrl(1, b.installation), 'http://localhost:3202/p/1')
    assert.deepEqual(readScannedCode(labelUrl(1, a.installation), a.installation), { kind: 'piece', pieceId: 1 })
    assert.deepEqual(readScannedCode(labelUrl(1, b.installation), a.installation), { kind: 'foreign' })
    assert.deepEqual(readScannedCode(labelUrl(1, a.installation), b.installation), { kind: 'foreign' })
    assert.deepEqual(readScannedCode('https://stock.app.rhinoautoglass.mx/p/1', a.installation), { kind: 'foreign' },
      'a Rhino-compatible catalog does not make A Rhino: printed Rhino labels are not A\'s')
    assert.deepEqual(readScannedCode('000001', a.installation), { kind: 'unknown' }, 'typed numbers go through the typed field')
  })

  test('permission overrides are per installation: A\'s denial does not reach B', async () => {
    const [adminA, adminB] = await Promise.all([cookies('a', 'admin'), cookies('b', 'admin')])
    assert.equal((await print('a', adminA, ACTOR.admin, RQ, 1)).status, 403)
    assert.deepEqual(await print('b', adminB, ACTOR.admin, RS, 1), { status: 201, ids: [4] })
  })

  test('sessions do not cross, even with both apps\' cookies on localhost', async () => {
    const [jarA, jarB] = await Promise.all([cookieJar('a', 'editor'), cookieJar('b', 'editor')])
    const nameA = cookieOptions(customer('a')).name!
    const nameB = cookieOptions(customer('b')).name!
    assert.notEqual(nameA, nameB)
    assert.ok([...jarA.keys()].every((name) => name.startsWith(nameA)))
    assert.ok([...jarB.keys()].every((name) => name.startsWith(nameB)))
    // One app's session alone is no session in the other.
    await rejected('a', header(jarB), '/api/inventory/search?q=RQ')
    await rejected('b', header(jarA), '/api/pieces/1')
    const page = await call('a', header(jarB), '/racks')
    assert.equal(page.status, 307)
    assert.equal(new URL(page.headers.get('location')!, customer('a').appOrigin).href, `${customer('a').appOrigin}/login`)
    // Ports do not separate cookies: a browser sends both to both. Each app
    // reads only its own name.
    const both = `${header(jarA)}; ${header(jarB)}`
    assert.deepEqual(await codes('a', both, 'A-ONLY'), ['A-ONLY-1'])
    assert.deepEqual(await codes('b', both, 'B-ONLY'), ['B-ONLY-1'])
    // A's valid session under B's cookie name: B's Auth did not sign it.
    const forged = new Map([...jarA].map(([name, value]) => [name.replace(nameA, nameB), value]))
    await rejected('b', header(forged), '/api/pieces/1')
  })

  test('each app answers only on its own origin', async () => {
    assert.equal(await withHost('a', '/login', 'localhost:3201'), 200)
    assert.equal(await withHost('a', '/login', 'localhost:3202'), 400)
    assert.equal(await withHost('b', '/login', 'localhost:3201'), 400)
    assert.equal(await withHost('a', '/login', '127.0.0.1:3201'), 400)
    assert.equal(await withHost('b', '/auth/callback?code=x', 'stock.otro-cliente.example'), 400)
  })

  test('products are administered in B alone, by B\'s own sessions; A keeps reading its source', async () => {
    const [chiefA, chiefB] = await Promise.all([cookies('a', 'super_admin'), cookies('b', 'super_admin')])
    const product = (sku: string) => ({
      actor_id: '00000000-0000-4000-8000-000000000001', request_id: randomUUID(), sku, name: 'Solo en B', barcode: null, active: true,
    })
    const inA = sql('a', 'SELECT count(*) FROM public.product_codes')
    assert.equal((await call('b', chiefB, '/api/products', product('000B-NEW'))).status, 201)
    const refused = await call('a', chiefA, '/api/products', product('000A-NEW'))
    assert.deepEqual([refused.status, (await refused.json()).code], [403, 'unsupported'])
    // The same person, by email and id, with the session of the other customer.
    await rejected('b', chiefA, '/api/products/access')
    await rejected('b', chiefA, '/productos')
    assert.ok([401, 307].includes((await call('b', chiefA, '/api/products', product('000A-IN-B'))).status))
    assert.deepEqual(await codes('b', chiefB, '000'), ['000123', '000B-NEW'])
    assert.deepEqual(await codes('a', chiefA, '000'), ['000123'])
    assert.equal(sql('a', 'SELECT count(*) FROM public.product_codes'), inA)
    assert.equal(sql('b', `SELECT count(*) FROM public.stock_products WHERE sku LIKE '000A%'`), '0')
    const [pageA, pageB] = await Promise.all([call('a', chiefA, '/productos'), call('b', chiefB, '/productos')])
    const [htmlA, htmlB] = await Promise.all([pageA.text(), pageB.text()])
    assert.ok(htmlA.includes('Los productos no se administran en esta instalación.') && !htmlA.includes('RQ00003GT'))
    assert.ok(htmlB.includes('000B-NEW') && !htmlB.includes('A-ONLY-1'))
  })

  test('a file of products is imported in B alone; its preview is worth nothing in A or to A\'s session', async () => {
    const [chiefA, chiefB] = await Promise.all([cookies('a', 'super_admin'), cookies('b', 'super_admin')])
    const actor = '00000000-0000-4000-8000-000000000001'
    const upload = (c: Customer, cookie: string, format: 'csv' | 'xlsx', bytes: Uint8Array) =>
      fetch(`${customer(c).appOrigin}/api/products/import/preview?actor_id=${actor}&format=${format}`, {
        method: 'POST', redirect: 'manual', headers: { cookie }, body: bytes as BodyInit,
      })
    const files = {
      csv: Buffer.from('sku,name,barcode,active\r\n000B-CSV,De un archivo,,sí\r\n'),
      xlsx: workbook([{ name: 'Productos', rows: [['sku', 'name', 'barcode', 'active'], ['000B-XLSX', 'De un libro', null, 'sí']] }]),
    }
    const inA = sql('a', 'SELECT md5(string_agg(p::text, chr(10) ORDER BY id)) FROM public.product_codes p')
    for (const format of ['csv', 'xlsx'] as const) {
      const refused = await upload('a', chiefA, format, files[format])
      assert.deepEqual([refused.status, (await refused.json()).code], [403, 'unsupported'])
      assert.ok([401, 307].includes((await upload('b', chiefA, format, files[format])).status), 'the session of the other customer')
      const { preview_id, digest } = await (await upload('b', chiefB, format, files[format])).json()
      const confirm = { actor_id: actor, request_id: randomUUID(), preview_id, digest }
      assert.equal((await call('a', chiefA, '/api/products/import/confirm', confirm)).status, 403)
      assert.ok([401, 307].includes((await call('b', chiefA, '/api/products/import/confirm', confirm)).status))
      // Nor can A, or a session of A, cancel it.
      const cancel = { actor_id: actor, preview_id }
      assert.equal((await call('a', chiefA, '/api/products/import/discard', cancel)).status, 403)
      assert.ok([401, 307].includes((await call('b', chiefA, '/api/products/import/discard', cancel)).status))
      const done = await call('b', chiefB, '/api/products/import/confirm', confirm)
      assert.deepEqual([done.status, (await done.json()).totals.create], [200, 1])
      const again = await (await upload('b', chiefB, format, files[format])).json()
      const withdrawn = await call('b', chiefB, '/api/products/import/discard', { ...cancel, preview_id: again.preview_id })
      assert.deepEqual([withdrawn.status, await withdrawn.json()], [200, { result: 'discarded' }])
    }
    assert.deepEqual(await codes('b', chiefB, '000B-'), ['000B-CSV', '000B-NEW', '000B-XLSX'])
    assert.deepEqual(await codes('a', chiefA, '000B'), [])
    assert.equal(sql('a', 'SELECT md5(string_agg(p::text, chr(10) ORDER BY id)) FROM public.product_codes p'), inA)
  })

  test('movements and the CSV export show only the installation\'s own work', async () => {
    const [chiefA, chiefB] = await Promise.all([cookies('a', 'super_admin'), cookies('b', 'super_admin')])
    const [csvA, csvB] = await Promise.all([call('a', chiefA, '/movimientos/csv'), call('b', chiefB, '/movimientos/csv')])
    assert.equal(csvA.status, 200)
    assert.equal(csvB.status, 200)
    const [textA, textB] = await Promise.all([csvA.text(), csvB.text()])
    assert.ok(textA.includes('RQ00003GT') && !textA.includes('RS00170GT'), 'A: only A\'s pieces')
    assert.ok(textB.includes('RS00170GT') && !textB.includes('RQ00003GT'), 'B: only B\'s pieces')
    assert.equal(textA.trim().split('\n').length, 1 + 3, 'A: two printed, one scanned in')
    assert.equal(textB.trim().split('\n').length, 1 + 4, 'B: four printed')
    const [pageA, pageB] = await Promise.all([call('a', chiefA, '/movimientos'), call('b', chiefB, '/movimientos')])
    assert.ok((await pageA.text()).includes('RQ00003GT'))
    assert.ok(!(await pageB.text()).includes('RQ00003GT'))
  })

  test('taking the inventory away from a person in A changes nothing for the same person in B', async () => {
    const people = ['viewer', 'super_admin'] as const
    const jars = await Promise.all((['a', 'b'] as const).flatMap((c) => people.map(async (role) => ({ c, role, cookie: await cookies(c, role) }))))
    // Piece 1, the counts, and what the piece page and the list say, with the sessions that are already open.
    const seen = (which: Customer) => Promise.all(jars.filter(({ c }) => c === which).map(async ({ c, role, cookie }) => {
      const [piece, counts, page, list, access] = await Promise.all(
        ['/api/pieces/1', '/api/inventory', '/p/1', '/lista-inventario', '/api/access'].map((path) => call(c, cookie, path)))
      const products = (html: string) => ['RQ00003GT', 'RS00170GT'].filter((code) => html.includes(code)).join()
      return [role, piece.status, counts.status, products(await page.text()), products(await list.text()), (await access.json()).can_view].join(' ')
    }))
    const rows = (c: Customer) => sql(c, `SELECT md5(concat(
      (SELECT string_agg(to_jsonb(t)::text, '' ORDER BY id) FROM public.stock_pieces t),
      (SELECT string_agg(to_jsonb(t)::text, '' ORDER BY id) FROM public.stock_piece_events t),
      (SELECT string_agg(to_jsonb(t)::text, '' ORDER BY id) FROM public.product_stock t),
      (SELECT string_agg(to_jsonb(t)::text, '' ORDER BY id) FROM public.user_permissions t)))`)
    const [allowedA, allowedB, rowsA, rowsB] = [await seen('a'), await seen('b'), rows('a'), rows('b')]
    assert.ok(allowedA.every((line) => line.includes(' 200 200 RQ00003GT')), allowedA.join(' / '))
    assert.ok(allowedB.every((line) => line.includes(' 200 200 RS00170GT')), allowedB.join(' / '))

    sql('a', `INSERT INTO public.user_permissions (user_id, permission_id, granted)
      SELECT u.id, p.id, false FROM auth.users u, public.permissions p
      WHERE u.email IN ('viewer@example.test', 'super_admin@example.test') AND p.app = 'stock' AND p.action = 'view' AND p.resource = 'inventory'`)
    try {
      assert.deepEqual(await seen('a'), people.map((role) => `${role} 403 403   false`), 'A: refused at once')
      assert.deepEqual(await seen('b'), allowedB, 'B: the same as before')
      assert.equal(rows('b'), rowsB, 'B: not a row')
    } finally {
      sql('a', `DELETE FROM public.user_permissions up USING public.permissions p WHERE up.permission_id = p.id AND p.action = 'view'`)
    }
    assert.deepEqual(await seen('a'), allowedA, 'A: back, with the same sessions')
    assert.equal(rows('a'), rowsA)
  })

  test('a person without a role is shown as such in both, never as a viewer', async () => {
    for (const c of ['a', 'b'] as const) {
      const html = await (await call(c, await cookies(c, 'norole'), '/lista-inventario')).text()
      assert.ok(html.includes('Sin rol asignado'), c)
      assert.ok(!/norole@example\.test<\/span> -\s*(<!-- -->)?\s*<span[^>]*>Viewer/.test(html), c)
    }
  })
}

if (PHASE === 'final') {
  // Here, with both servers stopped, because a running dev server keeps
  // replacing files. Only what it emitted counts (artifacts.ts), not its cache.
  const marks = (c: Customer) => {
    const { appOrigin, supabase } = customer(c)
    // The key's header, which names the project's own signing key: `supabase
    // status` signs the key again on every call, so the rest differs each time.
    return { 'Supabase URL': supabase.apiUrl, 'anon key': supabase.anonKey.split('.')[0], origin: appOrigin }
  }
  const foreign = (c: Customer) => ({ ...marks(c), 'cookie name': cookieOptions(customer(c)).name! })
  const emitted = (c: Customer) => `.stock-test/${customer(c).name}/next/dev`

  test('the build output of each app holds its own settings and nothing of the other', () => {
    assert.notEqual(marks('a')['anon key'], marks('b')['anon key'], 'separate signing keys')
    for (const c of ['a', 'b'] as const) assertOnlyOwn(emitted(c), marks(c), foreign(other(c)))
  })

  test('that check fails when one setting of the other app is in the output', () => {
    for (const c of ['a', 'b'] as const) {
      const copy = mkdtempSync(join(tmpdir(), 'stock-artifacts-'))
      try {
        for (const part of EMITTED) cpSync(join(emitted(c), part), join(copy, part), { recursive: true })
        assertOnlyOwn(copy, marks(c), foreign(other(c)))
        for (const [name, value] of Object.entries(foreign(other(c)))) {
          const planted = join(copy, 'static', 'planted.js')
          writeFileSync(planted, `x="${value}"`)
          assert.throws(() => assertOnlyOwn(copy, marks(c), foreign(other(c))), new RegExp(`foreign ${name} in static/planted\\.js`))
          rmSync(planted)
        }
      } finally {
        rmSync(copy, { recursive: true, force: true })
      }
    }
  })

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
    assert.equal(sql('a', `SELECT url FROM public.connected_apps WHERE key = 'access'`), 'http://localhost:3301')
    assert.equal(sql('b', `SELECT url FROM public.connected_apps WHERE key = 'access'`), 'http://localhost:3302')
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
    const kid = (c: Customer) =>
      execFileSync('curl', ['-fs', `${customer(c).supabase.apiUrl}/auth/v1/.well-known/jwks.json`], { encoding: 'utf8' })
    const a = JSON.parse(kid('a')).keys.map(({ kid }: { kid: string }) => kid)
    const b = JSON.parse(kid('b')).keys.map(({ kid }: { kid: string }) => kid)
    assert.ok(a.length > 0 && b.length > 0)
    assert.deepEqual(a.filter((id: string) => b.includes(id)), [])
  })
}

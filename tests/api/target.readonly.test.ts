import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test } from 'node:test'
import { cookieOptions } from '../app/instance.ts'
import { APP, instance, signIn, signInCookies, sqlRead } from './session.ts'

// Read-only: safe on a verified pre-provisioned target (STOCK_TEST_TARGET), and
// run on every disposable stack too. Signs in and reads; the database is the
// same afterwards, which the last test checks.

/** Everything the app could change, as one hash. */
const fingerprint = () =>
  sqlRead(`SELECT md5(concat_ws('|',
    (SELECT string_agg(row_to_json(p)::text, ',' ORDER BY id) FROM public.stock_pieces p),
    (SELECT string_agg(row_to_json(e)::text, ',' ORDER BY id) FROM public.stock_piece_events e),
    (SELECT string_agg(row_to_json(s)::text, ',' ORDER BY id) FROM public.product_stock s),
    (SELECT string_agg(row_to_json(r)::text, ',' ORDER BY id) FROM public.stock_racks r),
    (SELECT string_agg(row_to_json(u)::text, ',' ORDER BY user_id, permission_id) FROM public.user_permissions u)))`)
const before = fingerprint()

/** A GET with a Host header of our choosing (fetch does not send one). */
const withHost = (path: string, host: string) =>
  new Promise<number>((resolve, reject) => {
    const url = new URL(path, APP)
    request({ host: '127.0.0.1', port: url.port, path: url.pathname + url.search, headers: { host } }, (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    }).on('error', reject).end()
  })

test('the session cookies are this installation\'s', async () => {
  const names = (await signInCookies('viewer')).map(({ name }) => name.replace(/\.\d+$/, ''))
  const expected = cookieOptions(instance).name
  if (instance.installation.auth) {
    assert.ok(names.length > 0 && names.every((name) => name === expected), `${names} are named ${expected}`)
    assert.match(expected ?? '', new RegExp(`^sb-${instance.installation.customerId}-`))
  } else {
    assert.ok(names.every((name) => /^sb-[a-z0-9]+-auth-token$/.test(name)), 'Rhino keeps the Supabase default name')
  }
})

test('signed in, the roles read what their permissions allow; without a role, no piece', async () => {
  for (const role of ['viewer', 'editor', 'admin'] as const) {
    const as = await signIn(role)
    assert.ok([200, 404].includes((await as('/api/pieces/1')).status), `${role} may look a piece up`)
  }
  // The product search is for those who print, create or adjust: not viewers.
  assert.equal((await (await signIn('editor'))('/api/inventory/search?q=RS00170GT')).status, 200)
  assert.equal((await (await signIn('viewer'))('/api/inventory/search?q=RS00170GT')).status, 403)
  const nobody = await signIn('norole')
  const response = await nobody('/api/pieces/1')
  assert.equal(response.status, 403, 'a person without a role sees no piece, nor whether there is one')
  assert.equal((await (await nobody('/api/access')).json()).can_view, false)
})

test('typed piece numbers keep their meaning, leading zeros included', async () => {
  const as = await signIn('viewer')
  const [a, b] = await Promise.all([as('/api/pieces/1'), as('/api/pieces/000001')])
  assert.equal(a.status, b.status)
  assert.deepEqual(await a.text(), await b.text())
  assert.equal((await as('/api/pieces/abc')).status, 404)
})

test('signed out, nothing is answered', async () => {
  const response = await fetch(`${APP}/api/pieces/1`, { redirect: 'manual' })
  assert.ok([401, 307].includes(response.status), `answered ${response.status}`)
  assert.equal((await response.text()).includes('etiquetado'), false)
  const page = await fetch(`${APP}/racks`, { redirect: 'manual' })
  assert.equal(page.status, 307)
  assert.equal(new URL(page.headers.get('location')!, APP).origin, APP, 'the sign-in page is on this origin')
})

test('a request for another host is refused by a per-customer installation', async (t) => {
  if (!instance.installation.auth) return t.skip('Rhino compatibility mode keeps the 0.9 behaviour: no host check')
  const port = new URL(APP).port
  assert.equal(await withHost('/login', `localhost:${port}`), 200)
  assert.equal(await withHost('/login', `127.0.0.1:${port}`), 400)
  assert.equal(await withHost('/login', 'localhost:3999'), 400)
  assert.equal(await withHost('/login', 'stock.otro-cliente.example'), 400)
  assert.equal(await withHost('/auth/callback?code=x', 'stock.otro-cliente.example'), 400)
})

test('the database is unchanged', () => {
  assert.equal(fingerprint(), before)
})

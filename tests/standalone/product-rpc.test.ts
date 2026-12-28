// Product administration as the app will call it: real sign-ins, real tokens,
// PostgREST and its statement timeout (Phase 3A). The rules themselves are in
// db/product_admin.sql; this checks what a client gets over HTTP. Run by
// tests/standalone/env.sh test-db on a seeded standalone installation; it
// writes there.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { testInstance } from '../app/instance.ts'

const instance = testInstance()
assert.equal(instance.mode, 'disposable', 'only on a disposable stack')
const { apiUrl, anonKey } = instance.supabase

async function signIn(role: string) {
  const answer = await fetch(`${apiUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${role}@example.test`, password: 'local-only-pw' }),
  })
  assert.equal(answer.status, 200, `${role} signs in`)
  return ((await answer.json()) as { access_token: string }).access_token
}

async function call(token: string | null, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const answer = await fetch(`${apiUrl}/rest/v1/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      apikey: anonKey,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await answer.text()
  return { status: answer.status, body: text ? JSON.parse(text) : null }
}
/** The structured part of a refusal. */
const detail = (body: { details: string }) => JSON.parse(body.details)
const create = (sku: unknown, over = {}) => ({
  p_request_id: randomUUID(), p_sku: sku, p_name: 'Por HTTP', p_barcode: null, p_active: true, ...over,
})

const manager = await signIn('super_admin')
const viewer = await signIn('viewer')

test('who may', async () => {
  const can = await call(manager, 'rpc/stock_product_admin_capabilities', {})
  assert.deepEqual([can.status, can.body.supported, can.body.can_manage, can.body.reason], [200, true, true, null])
  assert.equal(can.body.limits.max_rows, 1000)
  const cannot = await call(viewer, 'rpc/stock_product_admin_capabilities', {})
  assert.deepEqual([cannot.status, cannot.body.can_manage, cannot.body.reason], [200, false, 'permission'])

  const refused = await call(viewer, 'rpc/create_stock_product', create('HTTP-NO'))
  assert.deepEqual([refused.status, refused.body.code, refused.body.details], [403, '42501', null])
  const anonymous = await call(null, 'rpc/stock_product_admin_capabilities', {})
  assert.deepEqual([anonymous.status, anonymous.body.code], [401, '42501'])
})

test('tables and private functions stay closed, managers included', async () => {
  for (const [path, body] of [
    ['stock_products?select=id', undefined],
    ['stock_products', { sku: 'HTTP-NO' }],
    ['rpc/stock_put_product', { p_sku: 'HTTP-NO', p_name: '' }],
    ['rpc/stock_product_plan', { p_rows: [] }],
    ['stock_product_changes?select=id', undefined],
  ] as const) {
    const answer = await call(manager, path, body)
    assert.ok([403, 404].includes(answer.status), `${path}: ${answer.status}`)
  }
  const other = await call(manager, 'stock_product_changes?select=id', undefined, { 'accept-profile': 'private' })
  assert.equal(other.status, 406)
})

test('a product, its retry and its refusals', async () => {
  const request = create('000HTTP')
  const first = await call(manager, 'rpc/create_stock_product', request)
  assert.deepEqual([first.status, first.body.result, first.body.product.sku], [200, 'created', '000HTTP'])
  assert.deepEqual(await call(manager, 'rpc/create_stock_product', request), first)

  const reused = await call(manager, 'rpc/create_stock_product', { ...request, p_name: 'Otra cosa' })
  assert.deepEqual([reused.body.code, detail(reused.body).code], ['55000', 'request_reused'])
  const taken = await call(manager, 'rpc/create_stock_product', create('000http'))
  assert.deepEqual([taken.status, taken.body.code, detail(taken.body).errors[0].code], [409, '23505', 'taken'])
  const invalid = await call(manager, 'rpc/create_stock_product', create(' '))
  assert.deepEqual([invalid.status, invalid.body.code, detail(invalid.body).errors], [400, '22023', [{ field: 'sku', code: 'required' }]])

  const { id, version } = first.body.product
  const edit = { p_request_id: randomUUID(), p_product_id: id, p_version: version, p_name: 'Editado', p_barcode: '0099', p_active: false }
  assert.equal((await call(manager, 'rpc/update_stock_product', edit)).body.result, 'updated')
  const stale = await call(manager, 'rpc/update_stock_product', { ...edit, p_request_id: randomUUID() })
  assert.deepEqual([stale.body.code, detail(stale.body).code, detail(stale.body).current.name], ['55000', 'stale_version', 'Editado'])
  const missing = await call(manager, 'rpc/update_stock_product', { ...edit, p_request_id: randomUUID(), p_product_id: randomUUID() })
  assert.deepEqual([missing.body.code, detail(missing.body).code], ['P0002', 'not_found'])
  const list = await call(manager, 'rpc/list_stock_products', { p_query: '0099', p_status: 'inactive', p_after: null, p_limit: 10 })
  assert.deepEqual(list.body.items.map((item: { sku: string }) => item.sku), ['000HTTP'])
  // The statuses PostgREST gives the other codes, for phase-3a-handoff.md.
  assert.deepEqual([reused.status, stale.status, missing.status], [500, 500, 500])
})

test('a review is withdrawn by its owner only, and then nobody confirms it', async () => {
  const other = await signIn('admin')
  const review = async (sku: string) =>
    (await call(manager, 'rpc/preview_stock_product_batch', { p_rows: [{ sku, name: '', barcode: null, active: true }] })).body
  const confirm = (token: string | null, p: { preview_id: string; digest: string }, request = randomUUID()) =>
    call(token, 'rpc/confirm_stock_product_batch', { p_request_id: request, p_preview_id: p.preview_id, p_digest: p.digest })
  const discard = (token: string | null, id: unknown) => call(token, 'rpc/discard_stock_product_preview', { p_preview_id: id })
  const refused = ({ status, body }: Awaited<ReturnType<typeof call>>) => [status, body.code, body.details && detail(body).code]
  const gone = [500, '55000', 'preview_unavailable']

  const kept = await review('HTTP-CANCEL')
  assert.deepEqual(refused(await discard(null, kept.preview_id)), [401, '42501', null], 'signed out')
  assert.deepEqual(refused(await discard(viewer, kept.preview_id)), [403, '42501', null], 'without the permission')
  assert.deepEqual(refused(await discard(other, kept.preview_id)), gone, "another manager's")
  assert.deepEqual(refused(await discard(manager, randomUUID())), gone, 'unknown: the same answer')
  assert.deepEqual(refused(await discard(manager, null)), [400, '22023', 'invalid_request'])
  for (const path of ['rpc/stock_product_admin_discard', 'rpc/stock_purge_product_previews', 'stock_product_previews?select=id']) {
    assert.equal((await call(manager, path, path.includes('?') ? undefined : {})).status, 404, path)
  }

  // None of that touched it: it can still be discarded, twice, and not confirmed.
  for (const time of ['first', 'again']) {
    const answer = await discard(manager, kept.preview_id)
    assert.deepEqual([answer.status, answer.body], [200, { result: 'discarded' }], time)
  }
  assert.deepEqual(refused(await confirm(manager, kept)), gone)
  const list = await call(manager, 'rpc/list_stock_products', { p_query: 'HTTP-CANCEL', p_status: 'all', p_after: null, p_limit: 10 })
  assert.equal(list.body.total, 0)

  const done = await review('HTTP-DONE')
  const request = randomUUID()
  const receipt = await confirm(manager, done, request)
  assert.equal(receipt.body.result, 'applied')
  const late = await discard(manager, done.preview_id)
  assert.deepEqual([late.status, late.body], [200, { result: 'confirmed', request_id: request, answer: receipt.body }])
  assert.deepEqual(refused(await discard(other, done.preview_id)), gone, "another person's import is not told")
})

test('the largest batch goes through the API, twice the bytes allowed does not', async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    sku: `HTTP-${String(i).padStart(4, '0')}-${'S'.repeat(54)}`, name: 'ñ'.repeat(300), barcode: `B${String(i).padStart(63, '0')}`, active: true,
  }))
  const preview = await call(manager, 'rpc/preview_stock_product_batch', { p_rows: rows })
  assert.deepEqual([preview.status, preview.body.valid, preview.body.totals.create, preview.body.rows.length], [200, true, 1000, 1000])
  const confirm = { p_request_id: randomUUID(), p_preview_id: preview.body.preview_id, p_digest: preview.body.digest }
  const applied = await call(manager, 'rpc/confirm_stock_product_batch', confirm)
  assert.deepEqual([applied.status, applied.body.result, applied.body.totals.create], [200, 'applied', 1000])
  assert.deepEqual(await call(manager, 'rpc/confirm_stock_product_batch', confirm), applied)
  // The other direction: every row updated, the largest answer there is.
  const again = await call(manager, 'rpc/preview_stock_product_batch', { p_rows: rows.map((row) => ({ ...row, name: 'Ñ'.repeat(300) })) })
  assert.equal(again.body.totals.update, 1000)
  assert.ok(JSON.stringify(again.body).length * 2 < 4_500_000, 'the answer fits a Vercel response')

  const large = await call(manager, 'rpc/preview_stock_product_batch', { p_rows: rows.map((row) => ({ ...row, name: 'ñ'.repeat(2000) })) })
  assert.deepEqual([large.status, detail(large.body).errors], [400, [{ field: 'rows', code: 'too_large' }]])
})

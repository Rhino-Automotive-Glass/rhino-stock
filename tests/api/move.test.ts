import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { post, signIn } from './session.ts'
import { PRODUCT, asRole, actorId, printLabels, sql } from './fixtures.ts'

const racked = (quantity: number, rack = 'A14') => {
  const ids = printLabels(quantity)
  for (const id of ids) asRole('admin', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`)
  return ids
}
const pickUp = (ids: unknown, extra: object = {}) => post({ actor_id: actorId(), piece_ids: ids, scan_id: randomUUID(), ...extra })
const putDown = (ids: unknown, rack: unknown, extra: object = {}) =>
  post({ actor_id: actorId(), piece_ids: ids, rack, scan_id: randomUUID(), ...extra })
const states = (ids: number[]) =>
  sql(`SELECT string_agg(concat_ws('@', status, ubicacion, holder), ',' ORDER BY id) FROM public.stock_pieces
       WHERE id IN (${ids.join(',')})`)

test('picking up and putting down, each once', async () => {
  const editor = await signIn('editor')
  const ids = racked(2)
  const request = pickUp(ids)

  const response = await editor('/api/pieces/pick-up', request)
  assert.equal(response.status, 200)
  const { pieces } = await response.json()
  assert.deepEqual(pieces.map((p: { result: string; rack: string; etiquetado: string }) => [p.result, p.rack, p.etiquetado]),
    [['picked_up', 'A14', PRODUCT.code], ['picked_up', 'A14', PRODUCT.code]])
  assert.equal(states(ids), 'in_hand@editor@example.test,in_hand@editor@example.test')
  assert.equal((await editor('/api/pieces/pick-up', request)).status, 200, 'the same request again is a retry')

  const down = putDown(ids, 'b35')
  const put = await editor('/api/pieces/put-down', down)
  assert.equal(put.status, 200)
  const saved = await put.json()
  assert.deepEqual([saved.result, saved.pieces.map((p: { result: string }) => p.result)], ['saved', ['put_down', 'put_down']])
  assert.equal(states(ids), 'in_rack@B35,in_rack@B35')
  assert.equal((await editor('/api/pieces/put-down', down)).status, 200, 'the same request again is a retry')
})

test('from the rack window, and back where they came from', async () => {
  const editor = await signIn('editor')
  const ids = racked(2, 'B35')
  const { pieces } = await (await editor('/api/pieces/pick-up', pickUp(ids, {
    scanned: false, rack_id: Number(sql("SELECT id FROM public.stock_racks WHERE name='B35'")),
  }))).json()
  assert.deepEqual(pieces.map((p: { result: string }) => p.result), ['picked_up', 'picked_up'])
  assert.equal(sql(`SELECT bool_and(sin_escaneo) FROM public.stock_piece_events WHERE action = 'picked_up'
                    AND piece_id IN (${ids.join(',')})`), 't')
  const home = await (await editor('/api/pieces/put-down', putDown(ids, null))).json()
  assert.deepEqual(home.pieces.map((p: { ubicacion: string }) => p.ubicacion), ['B35', 'B35'])
})

test('a rack that is not in the list is an answer, and nothing moves', async () => {
  const editor = await signIn('editor')
  const ids = racked(1)
  await editor('/api/pieces/pick-up', pickUp(ids))
  const response = await editor('/api/pieces/put-down', putDown(ids, 'Z99'))
  assert.deepEqual([response.status, (await response.json()).result], [200, 'unknown_rack'])
  assert.equal(states(ids), 'in_hand@editor@example.test')
})

test('moving refuses bad input and roles without the permission', async () => {
  const editor = await signIn('editor')
  const ids = racked(1)
  const cases: [string, RequestInit][] = [
    ['/api/pieces/pick-up', pickUp(ids, { scanned: false })],
    ['/api/pieces/pick-up', pickUp([])],
    ['/api/pieces/pick-up', pickUp(['abc'])],
    ['/api/pieces/pick-up', pickUp(Array.from({ length: 201 }, (_, i) => i + 1))],
    ['/api/pieces/pick-up', pickUp(ids, { scan_id: 'x' })],
    ['/api/pieces/pick-up', pickUp(ids, { scanned: 'yes' })],
    ['/api/pieces/put-down', putDown(ids, 14)],
    ['/api/pieces/put-down', putDown(ids, 'x'.repeat(41))],
    ['/api/pieces/put-down', putDown(ids, 'A14', { scan_id: 'x' })],
    ['/api/pieces/put-down', putDown([], 'A14')],
  ]
  for (const [path, request] of cases) {
    assert.equal((await editor(path, request)).status, 400, `${path} ${request.body}`)
  }
  for (const role of ['quality_assurance', 'approver', 'viewer', 'norole'] as const) {
    const as = await signIn(role)
    assert.equal((await as('/api/pieces/pick-up', pickUp(ids))).status, 403, role)
    assert.equal((await as('/api/pieces/put-down', putDown(ids, 'B35'))).status, 403, role)
  }
  assert.equal(states(ids), 'in_rack@A14')
})

test('pending operations fail closed after an account change or from an old tab', async () => {
  const admin = await signIn('admin')
  const ids = racked(1)
  for (const actor_id of [actorId(), undefined]) {
    for (const [action, body] of [
      ['in', { piece_id: ids[0], rack: 'B35', confirm: 'move' }],
      ['pick-up', { piece_ids: ids }],
      ['put-down', { piece_ids: ids, rack: 'B35' }],
      ['out', { piece_ids: ids, reason: 'sold' }],
      ['register', { product_code_id: PRODUCT.id, rack: 'B35', request_id: randomUUID() }],
    ] as const) {
      const response = await admin('/api/pieces/' + action, post({ ...body, actor_id, scan_id: randomUUID() }))
      assert.equal(response.status, 409, action)
    }
  }
  assert.equal(states(ids), 'in_rack@A14')
})

test('put-down retries reject changes to either the destination or selection', async () => {
  const editor = await signIn('editor')
  const ids = racked(2)
  const scan_id = randomUUID()
  await editor('/api/pieces/pick-up', pickUp(ids))
  const send = (pieces: number[], rack: string) => editor('/api/pieces/put-down', putDown(pieces, rack, { scan_id }))
  const original = await (await send([ids[0]], 'A14')).json()
  assert.equal((await send(ids, 'A14')).status, 409)
  assert.equal((await send([ids[0]], 'B35')).status, 409)
  assert.deepEqual(await (await send([ids[0]], 'A14')).json(), original)
  assert.equal(states(ids), 'in_rack@A14,in_hand@editor@example.test')
})

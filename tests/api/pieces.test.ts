import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { APP, post, signIn } from './session.ts'
import { PRODUCT, asRole, actorId, printLabels, sql } from './fixtures.ts'

const scanIn = (pieceId: unknown, extra: object = {}) =>
  post({ actor_id: actorId(), piece_id: pieceId, rack: 'a14', scan_id: randomUUID(), ...extra })

test('scanning in: added once, then a duplicate that says who and where', async () => {
  const editor = await signIn('editor')
  const [piece] = printLabels(1)
  const request = scanIn(piece)

  const first = await editor('/api/pieces/in', request)
  assert.equal(first.status, 200)
  const added = await first.json()
  assert.deepEqual([added.result, added.piece.etiquetado, added.piece.ubicacion], ['added', PRODUCT.code, 'A14'])

  const retried = await (await editor('/api/pieces/in', request)).json()
  assert.equal(retried.result, 'added', 'the same request again is a retry, not a duplicate')

  const admin = await signIn('admin')
  const again = await admin('/api/pieces/in', scanIn(piece, { actor_id: actorId('admin') }))
  assert.equal(again.status, 200)
  const duplicate = await again.json()
  assert.deepEqual([duplicate.result, duplicate.last.actor, duplicate.last.ubicacion],
    ['duplicate_same_rack', 'editor@example.test', 'A14'])
})

test('moving needs the confirmation', async () => {
  const editor = await signIn('editor')
  const [piece] = printLabels(1)
  await editor('/api/pieces/in', scanIn(piece, { rack: 'B35' }))
  assert.equal((await (await editor('/api/pieces/in', scanIn(piece))).json()).result, 'duplicate_other_rack')
  const moved = await (await editor('/api/pieces/in', scanIn(piece, { confirm: 'move' }))).json()
  assert.deepEqual([moved.result, moved.piece.ubicacion], ['moved', 'A14'])
})

test('a number nobody printed is an answer, not an error', async () => {
  const editor = await signIn('editor')
  const response = await editor('/api/pieces/in', scanIn(999999))
  assert.deepEqual([response.status, await response.json()], [200, { result: 'unknown', piece: null, last: null }])
})

test('scanning in refuses bad input', async () => {
  const editor = await signIn('editor')
  const [piece] = printLabels(1)
  const cases: [RequestInit, string][] = [
    [scanIn(piece, { rack: '' }), 'Elige un rack, con un nombre de hasta 40 caracteres'],
    [scanIn(piece, { rack: 'x'.repeat(41) }), 'Elige un rack, con un nombre de hasta 40 caracteres'],
    [scanIn(piece, { rack: 14 }), 'Elige un rack, con un nombre de hasta 40 caracteres'],
    [scanIn('abc'), 'Datos no válidos'],
    [scanIn(piece, { scan_id: 'x' }), 'Datos no válidos'],
    [scanIn(piece, { confirm: 'force' }), 'Datos no válidos'],
  ]
  for (const [request, error] of cases) {
    const response = await editor('/api/pieces/in', request)
    assert.deepEqual([response.status, await response.json()], [400, { error }], String(request.body))
  }
  assert.equal(sql(`SELECT status FROM public.stock_pieces WHERE id = ${piece}`), 'printed')
})

test('only roles with the permission can scan in', async () => {
  const [piece] = printLabels(1)
  for (const role of ['quality_assurance', 'approver', 'viewer', 'norole'] as const) {
    assert.equal((await (await signIn(role))('/api/pieces/in', scanIn(piece))).status, 403, role)
  }
  // Followed like the browser does: the login page must not look like a saved scan.
  const signedOut = await fetch(`${APP}/api/pieces/in`, {
    ...scanIn(piece), headers: { 'content-type': 'application/json' },
  })
  assert.ok(signedOut.redirected || signedOut.status === 401, `${signedOut.status}`)
  assert.equal(sql(`SELECT status FROM public.stock_pieces WHERE id = ${piece}`), 'printed')
})

const scanOut = (pieceIds: unknown, extra: object = {}) =>
  post({ actor_id: actorId(), piece_ids: pieceIds, reason: 'sold', scan_id: randomUUID(), ...extra })
const states = (ids: number[]) =>
  sql(`SELECT string_agg(concat_ws('@', status, ubicacion), ',' ORDER BY id) FROM public.stock_pieces WHERE id IN (${ids})`)
const rack = (id: number) => asRole('admin', `SELECT public.scan_stock_piece_in(${id}, 'A14', gen_random_uuid())`)

test('scanning out: all the pieces leave, once', async () => {
  const editor = await signIn('editor')
  const ids = printLabels(2)
  ids.forEach(rack)
  const request = scanOut(ids)
  const response = await editor('/api/pieces/out', request)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).result, 'saved')
  assert.equal(states(ids), 'sold,sold')
  assert.equal((await editor('/api/pieces/out', request)).status, 200, 'the same request again is a retry')
})

test('scanning out: one piece with a problem stops the list and is named', async () => {
  const editor = await signIn('editor')
  const ids = printLabels(2)
  ids.forEach(rack)
  await editor('/api/pieces/out', scanOut([ids[0]]))
  const response = await editor('/api/pieces/out', scanOut(ids, { reason: 'broken' }))
  assert.equal(response.status, 409)
  const body = await response.json()
  assert.equal(body.error, 'No se registró la salida: alguna pieza ya no está en el stock')
  assert.deepEqual(body.pieces.map(({ id, problem }: Record<string, unknown>) => [id, problem]),
    [[ids[0], 'already_out'], [ids[1], null]])
  assert.equal(states(ids), 'sold,in_rack@A14')
})

test('scanning out refuses bad input and roles without the permission', async () => {
  const editor = await signIn('editor')
  const ids = printLabels(1)
  for (const request of [
    scanOut(ids, { reason: 'lost' }), scanOut([]), scanOut('1'), scanOut(['1']), scanOut([1.5]),
    scanOut(ids, { scan_id: null }), scanOut(Array.from({ length: 201 }, (_, index) => index + 1)),
  ]) {
    assert.equal((await editor('/api/pieces/out', request)).status, 400, String(request.body).slice(0, 80))
  }
  for (const role of ['quality_assurance', 'viewer'] as const) {
    assert.equal((await (await signIn(role))('/api/pieces/out', scanOut(ids))).status, 403, role)
  }
  assert.equal(states(ids), 'printed')
})

test('one piece can be looked up', async () => {
  const viewer = await signIn('viewer')
  const [id] = printLabels(1)
  rack(id)
  asRole('editor', `SELECT public.reprint_stock_label(${id}, gen_random_uuid())`)
  const response = await viewer(`/api/pieces/${id}`)
  assert.equal(response.status, 200)
  const { piece, last } = await response.json()
  assert.deepEqual([piece.id, piece.status, piece.ubicacion], [id, 'in_rack', 'A14'])
  assert.deepEqual([last.action, last.actor], ['scanned_in', 'admin@example.test'])
  for (const missing of ['/api/pieces/999999', '/api/pieces/abc']) {
    const none = await viewer(missing)
    assert.deepEqual([none.status, await none.json()], [404, { error: 'Esta etiqueta no existe' }])
  }
})

test('batch scans classify without writing and reject an ineligible group even when posted directly', async () => {
  const editor = await signIn('editor')
  const [fresh, existing] = printLabels(2)
  rack(existing)
  const endpoint = '/api/pieces/batch'
  const actor_id = actorId()
  const check = { actor_id, action: 'check', ids: [existing, fresh] }
  const read = await editor(endpoint, post(check))
  assert.equal(read.status, 200)
  assert.match(read.headers.get('cache-control') ?? '', /no-store/)
  const [stock, printed] = await read.json()
  assert.deepEqual([stock.id, stock.result, printed.id, printed.result], [existing, 'stock', fresh, 'new'])
  assert.equal(states([fresh, existing]), 'printed,in_rack@A14')
  const versions = { [fresh]: printed.version, [existing]: stock.version }
  const exit = { actor_id, versions, action: 'sold', destination: null, scan_id: randomUUID() }
  const conflict = await editor(endpoint, post(exit))
  assert.deepEqual(await conflict.json(), { result: 'changed', pieces: [{ id: fresh }] })
  assert.equal((await editor('/api/pieces/out', scanOut([fresh, existing]))).status, 409)
  assert.equal(states([fresh, existing]), 'printed,in_rack@A14')
  assert.equal((await editor(endpoint, post({ ...check, ids: [fresh, fresh] }))).status, 400)
  assert.equal((await editor(endpoint, post({ ...exit, actor_id: actorId('admin') }))).status, 409)
  assert.equal((await (await signIn('viewer'))(endpoint, post(check))).status, 403)
  const sale = post({ ...exit, versions: { [existing]: stock.version } })
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await editor(endpoint, sale)).json(), { result: 'saved' })
  assert.equal(states([fresh, existing]), 'printed,sold')
  assert.equal(sql(`SELECT count(*) FROM public.stock_piece_events WHERE piece_id = ${existing} AND action = 'sold'`), '1')
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { APP, post, signIn } from './session.ts'
import { ARCHIVED_PRODUCT_ID, OTHER_PRODUCT, PRODUCT, asRole, actorId, printLabels, sql } from './fixtures.ts'

const print = (extra: object = {}) =>
  post({ actor_id: actorId(), product_code_id: PRODUCT.id, quantity: 2, batch_id: randomUUID(), ...extra })
const pieceCount = () => Number(sql('SELECT count(*) FROM public.stock_pieces'))

test('printing returns the new pieces, once per batch', async () => {
  const editor = await signIn('editor')
  const request = print()

  const response = await editor('/api/labels', request)
  assert.equal(response.status, 201)
  const { pieces } = await response.json()
  assert.deepEqual(
    pieces.map((piece: Record<string, unknown>) => [piece.etiquetado, piece.status, piece.created_by]),
    Array(2).fill([PRODUCT.code, 'printed', 'editor@example.test'])
  )

  const before = pieceCount()
  const again = await (await editor('/api/labels', request)).json()
  assert.deepEqual(again.pieces, pieces)
  assert.equal(pieceCount(), before)
})

test('printing refuses bad input with a message in Spanish', async () => {
  const editor = await signIn('editor')
  const before = pieceCount()
  const cases: [object, number, string][] = [
    [{ quantity: 101 }, 400, 'Escribe una cantidad de 1 a 100 etiquetas'],
    [{ quantity: 0 }, 400, 'Escribe una cantidad de 1 a 100 etiquetas'],
    [{ quantity: 1.5 }, 400, 'Escribe una cantidad de 1 a 100 etiquetas'],
    [{ product_code_id: 'RQ00003GT' }, 400, 'Elige un producto de la lista'],
    [{ batch_id: undefined }, 400, 'Datos no válidos'],
    [{ product_code_id: ARCHIVED_PRODUCT_ID }, 404, 'El producto no existe o está archivado'],
  ]
  for (const [extra, status, error] of cases) {
    const response = await editor('/api/labels', print(extra))
    assert.deepEqual([response.status, await response.json()], [status, { error }], JSON.stringify(extra))
  }
  assert.equal(pieceCount(), before)
})

test('a label can be cancelled until it is scanned', async () => {
  const editor = await signIn('editor')
  const [unused, racked] = printLabels(2)
  asRole('editor', `SELECT public.scan_stock_piece_in(${racked}, 'A14', gen_random_uuid())`)

  const cancelled = await editor(`/api/labels/${unused}/cancel`, post({ scan_id: randomUUID() }))
  assert.equal(cancelled.status, 200)
  assert.equal((await cancelled.json()).piece.status, 'cancelled')

  const refused = await editor(`/api/labels/${racked}/cancel`, post({ scan_id: randomUUID() }))
  assert.equal(refused.status, 409)
  assert.deepEqual(await refused.json(), { error: 'La etiqueta ya fue escaneada y no se puede cancelar' })

  const reprint = await editor(`/api/labels/${unused}/reprint`, post({ scan_id: randomUUID() }))
  assert.equal(reprint.status, 409)
  assert.deepEqual(await reprint.json(), { error: 'La etiqueta está cancelada y no se puede reimprimir' })
})

test('a reprint is recorded', async () => {
  const editor = await signIn('editor')
  const [piece] = printLabels(1)
  const response = await editor(`/api/labels/${piece}/reprint`, post({ scan_id: randomUUID() }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).piece.id, piece)
  assert.equal(sql(`SELECT action || ' ' || actor FROM public.stock_piece_events WHERE piece_id = ${piece} ORDER BY id DESC LIMIT 1`),
    'reprinted editor@example.test')
})

test('labels that do not exist', async () => {
  const editor = await signIn('editor')
  for (const path of ['/api/labels/999999/cancel', '/api/labels/abc/cancel', '/api/labels/999999/reprint']) {
    const response = await editor(path, post({ scan_id: randomUUID() }))
    assert.deepEqual([response.status, await response.json()], [404, { error: 'Esta etiqueta no existe' }], path)
  }
  const [piece] = printLabels(1)
  assert.equal((await editor(`/api/labels/${piece}/cancel`, post({}))).status, 400)
})

test('only roles with the permission can print, reprint or cancel', async () => {
  const [piece] = printLabels(1)
  const before = pieceCount()
  for (const role of ['quality_assurance', 'approver', 'viewer', 'norole'] as const) {
    const as = await signIn(role)
    assert.equal((await as('/api/labels', print())).status, 403, `${role} print`)
    assert.equal((await as(`/api/labels/${piece}/cancel`, post({ scan_id: randomUUID() }))).status, 403, `${role} cancel`)
    assert.equal((await as(`/api/labels/${piece}/reprint`, post({ scan_id: randomUUID() }))).status, 403, `${role} reprint`)
  }
  for (const role of ['super_admin', 'admin'] as const) {
    assert.equal((await (await signIn(role))('/api/labels', print({ quantity: 1, actor_id: actorId(role) }))).status, 201, role)
  }
  const signedOut = await fetch(`${APP}/api/labels`, { ...print(), redirect: 'manual' })
  assert.notEqual(signedOut.status, 201)
  assert.equal(pieceCount(), before + 2)
})

test('printing and scanning do not change what each role could already do', async () => {
  const quality = await signIn('quality_assurance')
  assert.equal((await quality('/api/inventory', post({ etiquetado: 'X', ubicacion: 'B', unidades: 1 }))).status, 403)
  const editor = await signIn('editor')
  assert.equal((await editor('/api/inventory', post({ etiquetado: 'X', ubicacion: 'B', unidades: 1 }))).status, 201)
})

const correct = (product_code_id: string = OTHER_PRODUCT.id, scan_id: string = randomUUID()) =>
  post({ product_code_id, scan_id })
const labelOf = (id: number) =>
  sql(`SELECT concat_ws('/', etiquetado, product_code_id, status) FROM public.stock_pieces WHERE id = ${id}`)
const corrections = (id: number) =>
  sql(`SELECT count(*) FROM public.stock_piece_events WHERE piece_id = ${id} AND action = 'corrected'`)

test('a label can be corrected to another product, once per request', async () => {
  const [piece] = printLabels(1)
  const editor = await signIn('editor')
  const request = correct()

  const response = await editor(`/api/labels/${piece}/correct`, request)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.result, 'corrected')
  assert.equal(body.piece.etiquetado, OTHER_PRODUCT.code)
  assert.equal(labelOf(piece), `${OTHER_PRODUCT.code}/${OTHER_PRODUCT.id}/printed`)

  const again = await editor(`/api/labels/${piece}/correct`, request)
  assert.equal(again.status, 200, 'the same request sent twice')
  assert.equal((await again.json()).result, 'corrected')
  assert.equal(corrections(piece), '1')

  const same = await editor(`/api/labels/${piece}/correct`, correct())
  assert.equal((await same.json()).result, 'unchanged')
  assert.equal(corrections(piece), '1')
})

test('a correction refuses what cannot be corrected, with a message in Spanish', async () => {
  const [free, sold] = printLabels(2)
  asRole('editor', `SELECT public.scan_stock_piece_in(${sold}, 'A14', gen_random_uuid())`)
  asRole('editor', `SELECT public.scan_stock_pieces_out(ARRAY[${sold}]::bigint[], 'sold', gen_random_uuid())`)
  const editor = await signIn('editor')
  const cases: [string, RequestInit, number, string][] = [
    [`/api/labels/${free}/correct`, correct(ARCHIVED_PRODUCT_ID), 404, 'El producto no existe o está archivado'],
    [`/api/labels/${free}/correct`, correct(randomUUID()), 404, 'El producto no existe o está archivado'],
    [`/api/labels/${free}/correct`, correct('RS00170GT'), 400, 'Elige un producto de la lista'],
    [`/api/labels/${free}/correct`, correct(OTHER_PRODUCT.id, 'once'), 400, 'Datos no válidos'],
    [`/api/labels/${sold}/correct`, correct(), 409, 'Esta etiqueta ya salió del stock o está cancelada, no se puede corregir'],
    ['/api/labels/999999/correct', correct(), 404, 'Esta etiqueta no existe'],
    ['/api/labels/abc/correct', correct(), 404, 'Esta etiqueta no existe'],
  ]
  for (const [path, init, status, error] of cases) {
    const response = await editor(path, init)
    assert.equal(response.status, status, `${path} ${init.body}`)
    assert.deepEqual(await response.json(), { error }, `${path} ${init.body}`)
  }
  assert.equal(labelOf(free), `${PRODUCT.code}/${PRODUCT.id}/printed`)
})

test('only roles that print can correct a label', async () => {
  const [piece] = printLabels(1)
  for (const role of ['quality_assurance', 'approver', 'viewer', 'norole'] as const) {
    const as = await signIn(role)
    assert.equal((await as(`/api/labels/${piece}/correct`, correct())).status, 403, role)
  }
  const signedOut = await fetch(`${APP}/api/labels/${piece}/correct`, { ...correct(), redirect: 'manual' })
  assert.notEqual(signedOut.status, 200)
  assert.equal(corrections(piece), '0')
  for (const role of ['super_admin', 'admin'] as const) {
    const response = await (await signIn(role))(`/api/labels/${piece}/correct`, correct(role === 'admin' ? PRODUCT.id : OTHER_PRODUCT.id))
    assert.equal(response.status, 200, role)
  }
  assert.equal(corrections(piece), '2')
})


test('cancellation requests bound to another account cannot cancel a label', async () => {
  const editor = await signIn('editor')
  const [piece] = printLabels(1)
  const response = await editor(`/api/labels/${piece}/cancel`, post({
    scan_id: randomUUID(), actor_id: actorId('admin'),
  }))
  assert.equal(response.status, 409)
  assert.equal(sql(`SELECT status FROM public.stock_pieces WHERE id = ${piece}`), 'printed')
})

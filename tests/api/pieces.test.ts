import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { APP, PRODUCT, post, printLabels, signIn, sql } from './session.ts'

const scanIn = (pieceId: unknown, extra: object = {}) =>
  post({ piece_id: pieceId, rack: 'a14', scan_id: randomUUID(), ...extra })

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
  const again = await admin('/api/pieces/in', scanIn(piece))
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

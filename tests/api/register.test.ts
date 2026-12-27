import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { APP, post, signIn } from './session.ts'
import { ARCHIVED_PRODUCT_ID, PRODUCT, asRole, actorId, printLabels, resetRacks, sql } from './fixtures.ts'

const register = (extra: object = {}) =>
  post({ actor_id: actorId(), product_code_id: PRODUCT.id, rack: 'a14', request_id: randomUUID(), ...extra })
const rackId = (name: string) => sql(`SELECT id FROM public.stock_racks WHERE name = '${name}'`)
const putIn = (id: number, rack: string) =>
  asRole('editor', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`)

test('registering prints one label for the piece, already in the rack, and only once', async () => {
  resetRacks()
  const editor = await signIn('editor')
  const request = register()

  const first = await editor('/api/pieces/register', request)
  assert.equal(first.status, 201)
  const { piece } = await first.json()
  assert.deepEqual([piece.etiquetado, piece.status, piece.ubicacion], [PRODUCT.code, 'in_rack', 'A14'])

  const again = await editor('/api/pieces/register', request)
  assert.equal(again.status, 201)
  assert.equal((await again.json()).piece.id, piece.id, 'the same request again is a retry')
  assert.equal(sql('SELECT count(*) FROM public.stock_pieces'), '1')
  assert.equal(
    sql(`SELECT string_agg(action || ' ' || coalesce(ubicacion, '-'), ', ' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = ${piece.id}`),
    'printed -, scanned_in A14'
  )
})

test('a rack that is not in the list prints nothing', async () => {
  resetRacks()
  const editor = await signIn('editor')
  const response = await editor('/api/pieces/register', register({ rack: 'z9' }))
  assert.equal(response.status, 409)
  assert.equal((await response.json()).error, 'El rack Z9 no está en la lista')
  assert.equal(sql('SELECT count(*) FROM public.stock_pieces'), '0')
})

test('registering refuses bad input', async () => {
  resetRacks()
  const editor = await signIn('editor')
  const cases: [object, number, string][] = [
    [{ product_code_id: 'FW1' }, 400, 'Elige un producto de la lista'],
    [{ rack: '' }, 400, 'Elige un rack de la lista'],
    [{ rack: 'x'.repeat(41) }, 400, 'Elige un rack de la lista'],
    [{ request_id: 'once' }, 400, 'Datos no válidos'],
    [{ product_code_id: ARCHIVED_PRODUCT_ID }, 404, 'El producto no existe o está archivado'],
  ]
  for (const [extra, status, message] of cases) {
    const response = await editor('/api/pieces/register', register(extra))
    assert.equal(response.status, status, JSON.stringify(extra))
    assert.equal((await response.json()).error, message)
  }
  assert.equal(sql('SELECT count(*) FROM public.stock_pieces'), '0')
})

test('only roles that can print and scan register pieces', async () => {
  resetRacks()
  for (const role of ['quality_assurance', 'approver', 'viewer', 'norole'] as const) {
    const response = await (await signIn(role))('/api/pieces/register', register())
    assert.equal(response.status, 403, role)
  }
  const signedOut = await fetch(APP + '/api/pieces/register', { ...register(), redirect: 'manual' })
  assert.ok([401, 307].includes(signedOut.status))
  assert.equal(sql('SELECT count(*) FROM public.stock_pieces'), '0')
})

test('a rack shows its products with their label numbers; the manual count stays blind', async () => {
  resetRacks()
  sql(`DELETE FROM public.product_stock WHERE etiquetado <> 'RS00170GT'`)
  const [first, second, third] = printLabels(3)
  putIn(second, 'B35')
  putIn(first, 'B35')
  putIn(third, 'A14')

  const admin = await signIn('admin')
  const response = await admin(`/api/racks/${rackId('B35')}`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    name: 'B35',
    area: 'B',
    products: [
      { etiquetado: 'RS00170GT', pieces: [], rows: 1, counted: 5 },
      { etiquetado: PRODUCT.code, pieces: [first, second], rows: 0, counted: null },
    ],
  })

  // The editor did not count it: the row is there, its number is not.
  const editor = await signIn('editor')
  const seen = await (await editor(`/api/racks/${rackId('B35')}`)).json()
  assert.deepEqual(
    seen.products.find(({ etiquetado }: { etiquetado: string }) => etiquetado === 'RS00170GT'),
    { etiquetado: 'RS00170GT', pieces: [], rows: 1, counted: null }
  )
  assert.deepEqual((await (await editor(`/api/racks/${rackId('B 35')}`)).json()).products, [])

  assert.equal((await editor('/api/racks/999999')).status, 404)
  assert.equal((await editor('/api/racks/abc')).status, 404)
  assert.equal((await (await signIn('viewer'))(`/api/racks/${rackId('B35')}`)).status, 403)
})

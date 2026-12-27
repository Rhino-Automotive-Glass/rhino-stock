import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, test } from 'node:test'
import { APP, post, signIn, type Role } from './session.ts'
import { asRole, actorId, printLabels, sql } from './fixtures.ts'

const send = (method: 'PATCH' | 'DELETE', body?: unknown): RequestInit => ({ method, body: JSON.stringify(body) })
const answer = async (response: Response) => [response.status, await response.json()]
const racksOf = (area: string) =>
  sql(`SELECT string_agg(r.name, ',' ORDER BY r.name COLLATE "C") FROM public.stock_racks r
       JOIN public.stock_areas a ON a.id = r.area_id WHERE a.name = '${area}'`)
const idOf = (table: 'stock_areas' | 'stock_racks', name: string) =>
  Number(sql(`SELECT id FROM public.${table} WHERE name = '${name}'`))

before(() => {
  sql(`DELETE FROM public.stock_racks WHERE area_id IN (SELECT id FROM public.stock_areas WHERE name IN ('PATIO', 'BODEGA 1'));
       DELETE FROM public.stock_areas WHERE name IN ('PATIO', 'BODEGA 1')`)
})

test('areas and racks: add, change, delete', async () => {
  const admin = await signIn('admin')
  const created = await admin('/api/areas', post({ name: ' patio ' }))
  assert.equal(created.status, 200)
  const area = idOf('stock_areas', 'PATIO')

  assert.equal((await admin('/api/racks', post({ area_id: area, names: ['p1', 'P2', ' p  3'] }))).status, 200)
  assert.equal(racksOf('PATIO'), 'P 3,P1,P2')

  assert.deepEqual(await answer(await admin('/api/areas', post({ name: 'Patio' }))), [409, { error: 'El área PATIO ya existe' }])
  assert.deepEqual(await answer(await admin('/api/racks', post({ area_id: area, names: ['P4', 'P1', 'a14'] }))),
    [409, { error: 'Ya existen: A14 (área A), P1 (área PATIO). No se agregó ninguno.' }])
  assert.equal(racksOf('PATIO'), 'P 3,P1,P2', 'all of them or none')

  const p1 = idOf('stock_racks', 'P1')
  assert.deepEqual(await answer(await admin(`/api/racks/${p1}`, send('PATCH', { name: 'p2', area_id: area }))),
    [409, { error: 'El rack P2 ya existe' }])
  assert.equal((await admin(`/api/racks/${p1}`, send('PATCH', { name: 'p9', area_id: idOf('stock_areas', 'A') }))).status, 200)
  assert.ok(racksOf('A').includes('P9'))
  assert.equal((await admin(`/api/racks/${p1}`, send('DELETE'))).status, 200)
  assert.deepEqual(await answer(await admin(`/api/racks/${p1}`, send('DELETE'))), [404, { error: 'Ese rack ya no existe' }])

  assert.deepEqual(await answer(await admin(`/api/areas/${area}`, send('DELETE'))),
    [409, { error: 'Esa área tiene racks. Muévelos o elimínalos primero.' }])
  assert.equal((await admin(`/api/areas/${area}`, send('PATCH', { name: 'bodega 1' }))).status, 200)
  assert.equal(racksOf('BODEGA 1'), 'P 3,P2')
  sql(`DELETE FROM public.stock_racks WHERE area_id = ${area}`)
  assert.equal((await admin(`/api/areas/${area}`, send('DELETE'))).status, 200)
  assert.deepEqual(await answer(await admin(`/api/areas/${area}`, send('PATCH', { name: 'x' }))), [404, { error: 'Esa área ya no existe' }])
  assert.deepEqual(await answer(await admin('/api/racks', post({ area_id: area, names: ['P7'] }))), [404, { error: 'Esa área ya no existe' }])
})

test('a rack with pieces can change its name but not be deleted', async () => {
  const admin = await signIn('admin')
  const area = idOf('stock_areas', 'A')
  await admin('/api/racks', post({ area_id: area, names: ['T1'] }))
  const rack = idOf('stock_racks', 'T1')
  const [piece] = printLabels(1)
  asRole('editor', `SELECT public.scan_stock_piece_in(${piece}, 'T1', gen_random_uuid())`)
  assert.deepEqual(await answer(await admin(`/api/racks/${rack}`, send('DELETE'))),
    [409, { error: 'Ese rack tiene piezas. Sácalas o muévelas primero.' }])
  assert.equal((await admin(`/api/racks/${rack}`, send('PATCH', { name: 'T2', area_id: area }))).status, 200)
  assert.equal(sql(`SELECT ubicacion FROM public.stock_pieces WHERE id = ${piece}`), 'T2')
  sql(`DELETE FROM public.stock_piece_events WHERE piece_id = ${piece}; DELETE FROM public.stock_pieces WHERE id = ${piece}; DELETE FROM public.stock_racks WHERE name = 'T2'`)
})

test('bad input changes nothing', async () => {
  const admin = await signIn('admin')
  const area = idOf('stock_areas', 'A')
  const rack = idOf('stock_racks', 'A14')
  const before = racksOf('A')
  const name = 'Escribe un nombre de hasta 40 caracteres'
  const cases: [string, RequestInit, number, string][] = [
    ['/api/areas', post({ name: ' ' }), 400, name],
    ['/api/areas', post({ name: 5 }), 400, name],
    ['/api/areas', post({ name: 'x'.repeat(41) }), 400, name],
    [`/api/areas/${area}`, send('PATCH', { name: '' }), 400, name],
    ['/api/areas/abc', send('PATCH', { name: 'X' }), 404, 'Esa área ya no existe'],
    ['/api/racks', post({ area_id: area, names: [] }), 400, name],
    ['/api/racks', post({ area_id: area, names: ['A90', ''] }), 400, name],
    ['/api/racks', post({ area_id: area, names: 'A90' }), 400, name],
    ['/api/racks', post({ area_id: area, names: Array.from({ length: 101 }, (_, i) => `Z${i}`) }), 400, 'Agrega hasta 100 racks a la vez'],
    ['/api/racks', post({ area_id: 'x', names: ['A90'] }), 400, 'Datos no válidos'],
    [`/api/racks/${rack}`, send('PATCH', { name: '', area_id: area }), 400, name],
    [`/api/racks/${rack}`, send('PATCH', { name: 'A14', area_id: 999999 }), 404, 'Esa área ya no existe'],
    ['/api/racks/0', send('DELETE'), 404, 'Ese rack ya no existe'],
  ]
  for (const [path, request, status, error] of cases) {
    assert.deepEqual(await answer(await admin(path, request)), [status, { error }], `${request.method} ${path} ${request.body}`)
  }
  assert.equal(racksOf('A'), before)
})

test('only super_admin and admin can change racks', async () => {
  const area = idOf('stock_areas', 'A')
  const rack = idOf('stock_racks', 'A14')
  const before = racksOf('A')
  const requests: [string, RequestInit][] = [
    ['/api/areas', post({ name: 'X' })],
    [`/api/areas/${area}`, send('PATCH', { name: 'X' })],
    [`/api/areas/${area}`, send('DELETE')],
    ['/api/racks', post({ area_id: area, names: ['X1'] })],
    [`/api/racks/${rack}`, send('PATCH', { name: 'X1', area_id: area })],
    [`/api/racks/${rack}`, send('DELETE')],
  ]
  for (const role of ['editor', 'quality_assurance', 'approver', 'viewer', 'norole'] as Role[]) {
    const user = await signIn(role)
    for (const [path, request] of requests) {
      assert.equal((await user(path, request)).status, 403, `${role} ${request.method} ${path}`)
    }
  }
  for (const [path, request] of requests) {
    const response = await fetch(APP + path, { ...request, redirect: 'manual' })
    assert.ok([401, 307].includes(response.status), `signed out ${request.method} ${path}: ${response.status}`)
  }
  assert.equal(racksOf('A'), before)
})

test('scanning into a rack that is not in the list saves nothing and says so', async () => {
  const editor = await signIn('editor')
  const [piece] = printLabels(1)
  const response = await editor('/api/pieces/in', post({ actor_id: actorId(), piece_id: piece, rack: 'z99', scan_id: randomUUID() }))
  // An error status, so a page that was open before this version does not show it as saved.
  assert.deepEqual(await answer(response),
    [409, { error: 'El rack Z99 no está en la lista', result: 'unknown_rack', piece: null, last: null }])
  assert.equal(sql(`SELECT status FROM public.stock_pieces WHERE id = ${piece}`), 'printed')
})

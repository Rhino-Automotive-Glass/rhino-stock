// Seeing the inventory (stock.view.inventory) through the app's routes and pages,
// and straight through the database's own API with the same person's session.
// The rules themselves are proved in tests/db/inventory_view.sql.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { APP, instance, post, signIn, type Role } from './session.ts'
import { OTHER_PRODUCT, PRODUCT, actorId, asRole, clearOverrides, overridePermission, printLabels, resetRacks, sql } from './fixtures.ts'

const WITH_ROLE = ['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer'] as const
const NOBODY = 999999
const deny = (role: Role) => overridePermission(role, 'view.inventory', false)

/** The same requests that a person could make by hand, without the app. */
async function restAs(role: Role | null) {
  const { apiUrl, anonKey } = instance.supabase
  const client = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  if (role) {
    const { error } = await client.auth.signInWithPassword({ email: `${role}@example.test`, password: 'local-only-pw' })
    if (error) throw error
  }
  return client
}

let inRack: number, inHand: number, printed: number, rackId: number, count: string

before(() => {
  clearOverrides()
  resetRacks()
  ;[inRack, inHand, printed] = printLabels(3)
  asRole('editor', `SELECT public.scan_stock_piece_in(${inRack}, 'A14', gen_random_uuid());
                    SELECT public.scan_stock_piece_in(${inHand}, 'B35', gen_random_uuid());
                    SELECT public.pick_up_stock_pieces(ARRAY[${inHand}]::bigint[], gen_random_uuid())`)
  rackId = Number(sql(`SELECT id FROM public.stock_racks WHERE name = 'A14'`))
  count = sql(`INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
               VALUES ('${PRODUCT.code}', 'A14', 7, 'admin@example.test', 'admin@example.test', 'admin@example.test') RETURNING id`)
})
beforeEach(() => { clearOverrides() })
after(() => {
  clearOverrides()
  sql(`DELETE FROM public.product_stock WHERE id = '${count}'`)
  resetRacks()
})

const READS = () => [
  '/api/inventory',
  `/api/pieces/${inRack}`,
  `/api/pieces/${NOBODY}`,
  `/api/racks/${rackId}`,
  '/movimientos/csv',
]
const statuses = async (request: (path: string) => Promise<Response>, paths: string[]) =>
  Object.fromEntries(await Promise.all(paths.map(async (path) => [path, (await request(path)).status])))

test('who may see the inventory reads as before, and nothing may keep the answers', async () => {
  const viewer = await signIn('viewer')
  assert.ok((await (await viewer('/api/inventory')).json()).some(({ id }: { id: string }) => id === count))
  const { piece, last } = await (await viewer(`/api/pieces/${inRack}`)).json()
  assert.deepEqual([piece.etiquetado, piece.ubicacion, last.action], [PRODUCT.code, 'A14', 'scanned_in'])
  assert.equal((await viewer(`/api/pieces/${NOBODY}`)).status, 404)
  // Never theirs: the racks window is for who scans or manages, the movements for who confirms.
  assert.equal((await viewer(`/api/racks/${rackId}`)).status, 403)
  assert.equal((await viewer('/movimientos/csv')).status, 403)

  const admin = await signIn('admin')
  for (const path of ['/api/inventory', `/api/pieces/${inRack}`, `/api/racks/${rackId}`, '/movimientos/csv', '/api/access']) {
    const response = await admin(path)
    assert.equal(response.status, 200, path)
    assert.equal(response.headers.get('cache-control'), 'private, no-store', path)
  }
  assert.deepEqual(await (await admin('/api/access')).json(), { actor_id: actorId('admin'), can_view: true, can_confirm: true })
})

test('denied, every role is refused by every route, also for numbers that do not exist', async () => {
  for (const role of WITH_ROLE) {
    deny(role)
    const session = await signIn(role)
    assert.deepEqual(await statuses(session, READS()), Object.fromEntries(READS().map((path) => [path, 403])), role)
    assert.equal((await (await session('/api/access')).json()).can_view, false, role)
    const [real, unknown] = await Promise.all([inRack, NOBODY].map(async (id) => (await session(`/api/pieces/${id}`)).text()))
    assert.equal(real, unknown, `${role}: the refusal does not say whether the label exists`)
  }
})

test('denied, no page has a product, a rack content, a count or a person', async () => {
  for (const role of WITH_ROLE) {
    deny(role)
    const session = await signIn(role)
    for (const path of ['/lista-inventario', '/racks', '/racks?modo=mover', '/racks?modo=salida', '/movimientos', '/etiquetas',
      `/p/${inRack}`, `/etiquetas?q=${PRODUCT.code}`]) {
      // The example in an empty product field is not a product of the inventory.
      const html = (await (await session(path)).text()).replaceAll(`Ej: ${PRODUCT.code}`, '')
      assert.equal(html.includes(PRODUCT.code) && !path.includes('q='), false, `${role} ${path}: a product`)
      // What was searched is on the page, as typed; nothing else about it is.
      if (path.includes('q=')) assert.equal(/1 (libre|asignada)|Libres|Asignadas/.test(html), false, `${role} ${path}: a result`)
      assert.equal(/\d+ piezas? (en|con)/.test(html), false, `${role} ${path}: a total`)
      assert.equal(html.includes('Vacío') || html.includes('No hay registros'), false, `${role} ${path}: looks empty`)
      for (const other of ['editor', 'admin'].filter((name) => name !== role)) {
        assert.equal(new RegExp(`(?<!_)${other}@example\\.test`).test(html), false, `${role} ${path}: who`)
      }
    }
    // A QR code: the same page for a label that exists and for one that does not.
    const page = async (id: number) => {
      const [main] = (await (await session(`/p/${id}`)).text()).match(/<main[\s\S]*<\/main>/) ?? []
      assert.ok(main?.includes(`No. ${formatPieceNumber(id)}`), `${role} /p/${id}`)
      return main!.replaceAll(formatPieceNumber(id), 'N')
    }
    assert.equal(await page(inRack), await page(NOBODY), `${role}: /p tells an existing label from one that is not`)
  }
})

test('denied, the database gives the same person nothing either: no rows and no totals', async () => {
  const exact = { count: 'exact', head: true } as const
  for (const role of WITH_ROLE) {
    const client = await restAs(role)
    const read = async () => {
      const from = async (name: string) => (await client.from(name).select('*', exact)).count
      const counts = await client.rpc('stock_manual_counts', undefined, exact)
      return Promise.all([from('stock_pieces'), from('stock_piece_events'), from('stock_hand_pieces'), from('stock_hands'),
        client.from('product_stock').select('id', exact).then(({ count }) => count), counts.count])
    }
    const allowed = await read()
    assert.ok(allowed.every((n) => n !== null && n > 0), `${role} allowed: ${allowed}`)
    deny(role)
    assert.deepEqual(await read(), [0, 0, 0, 0, 0, 0], `${role} denied, with the session that was open`)
    clearOverrides()
    assert.deepEqual(await read(), allowed, `${role} restored`)
  }
})

test('the same session: denied at the next request, and back at the next one after it is restored', async () => {
  const session = await signIn('viewer')
  const see = async () => (await session(`/api/pieces/${inRack}`)).status
  assert.equal(await see(), 200)
  deny('viewer')
  assert.equal(await see(), 403)
  // A permission to do something is not one to look, however many there are.
  for (const permission of ['create.inventory', 'adjust.inventory', 'delete.inventory', 'approve.inventory', 'print.labels', 'scan.inventory', 'manage.racks']) {
    overridePermission('viewer', permission, true)
  }
  assert.deepEqual(await statuses(session, READS()), Object.fromEntries(READS().map((path) => [path, 403])))
  clearOverrides()
  assert.equal(await see(), 200)
})

test('without a role nothing is readable, whatever was granted; without a session everything asks for one', async () => {
  for (const permission of ['view.inventory', 'approve.inventory', 'scan.inventory']) overridePermission('norole', permission, true)
  const session = await signIn('norole')
  assert.deepEqual(await statuses(session, READS()), Object.fromEntries(READS().map((path) => [path, 403])))
  assert.equal((await (await session('/api/access')).json()).can_view, false)
  assert.equal((await (await session('/lista-inventario')).text()).includes(PRODUCT.code), false)
  assert.equal((await (await restAs('norole')).from('stock_pieces').select('id')).data?.length, 0)

  const signedOut = (path: string) => fetch(APP + path, { redirect: 'manual' })
  for (const path of [...READS(), '/api/access', '/lista-inventario', '/racks', `/p/${inRack}`]) {
    const response = await signedOut(path)
    assert.ok([401, 307].includes(response.status), `${path}: ${response.status}`)
    assert.equal((await response.text()).includes(PRODUCT.code), false, path)
  }
  const anonymous = await restAs(null)
  for (const name of ['stock_pieces', 'stock_piece_events', 'stock_hands', 'product_stock']) {
    const { data, error } = await anonymous.from(name).select('id')
    assert.ok(error || data.length === 0, name)
  }
})

test('denied, an editor still works by number, and the answers say only what happened', async () => {
  deny('editor')
  const editor = await signIn('editor')
  const mine = { actor_id: actorId() }
  const answer = async (path: string, body: object) => {
    const response = await editor(path, post({ ...mine, ...body }))
    return [response.status, await response.json()]
  }
  const nothing = { etiquetado: null, rack: null, mano: null }

  const batch = randomUUID()
  const [status, { pieces }] = await answer('/api/labels', { product_code_id: PRODUCT.id, quantity: 2, batch_id: batch })
  assert.equal(status, 201)
  assert.equal(pieces.length, 2)
  const [first, second] = pieces.map(({ id }: { id: number }) => id)
  const sheet = await (await editor(`/etiquetas/imprimir?lote=${batch}`)).text()
  assert.ok(sheet.includes(PRODUCT.code), 'the labels just printed say their product: it goes on the paper')
  assert.equal((await (await editor(`/etiquetas/imprimir?pieza=${inRack}`)).text()).includes(PRODUCT.code), true, 'printed by the same person')
  const [others] = printLabels(1, 'admin')
  assert.equal((await (await editor(`/etiquetas/imprimir?pieza=${others}`)).text()).includes(PRODUCT.code), false, 'printed by somebody else')

  assert.deepEqual(await answer('/api/pieces/in', { piece_id: first, rack: 'A14', scan_id: randomUUID() }),
    [200, { result: 'added', piece: null, last: null }])
  assert.deepEqual(await answer('/api/pieces/in', { piece_id: first, rack: 'B35', scan_id: randomUUID() }),
    [200, { result: 'duplicate_other_rack', piece: null, last: null }])
  assert.deepEqual(await answer('/api/pieces/pick-up', { piece_ids: [first], scan_id: randomUUID() }),
    [200, { pieces: [{ id: first, result: 'picked_up', ...nothing }] }])
  const [put, down] = await answer('/api/pieces/put-down', { piece_ids: [first], rack: 'B35', scan_id: randomUUID() })
  assert.equal(put, 200)
  assert.deepEqual([down.pieces[0].id, down.pieces[0].result, down.pieces[0].ubicacion ?? null], [first, 'put_down', null])
  const [out, gone] = await answer('/api/pieces/out', { piece_ids: [first], reason: 'sold', scan_id: randomUUID() })
  assert.equal(out, 200)
  assert.equal(JSON.stringify(gone).includes(PRODUCT.code) || JSON.stringify(gone).includes('B35'), false)
  assert.equal(sql(`SELECT status FROM public.stock_pieces WHERE id = ${first}`), 'sold')

  // Correct and cancel, by number too.
  const corrected = await editor(`/api/labels/${second}/correct`, post({ ...mine, product_code_id: OTHER_PRODUCT.id, scan_id: randomUUID() }))
  assert.equal(corrected.status, 200, await corrected.clone().text())
  assert.equal((await editor(`/api/labels/${second}/cancel`, post({ scan_id: randomUUID() }))).status, 200)
  assert.equal(sql(`SELECT status || etiquetado FROM public.stock_pieces WHERE id = ${second}`), `cancelled${OTHER_PRODUCT.code}`)
  assert.equal(sql(`SELECT status FROM public.stock_pieces WHERE id = ${printed}`), 'printed')
})

test('denied, a manual count can be added but not read back, changed, confirmed or deleted', async () => {
  deny('admin')
  const admin = await signIn('admin')
  const created = await admin('/api/inventory', post({ etiquetado: 'SIN-VER', ubicacion: 'A14', unidades: 3 }))
  try {
    assert.deepEqual([created.status, await created.json()], [201, { success: true }])
    const id = sql(`SELECT id FROM public.product_stock WHERE etiquetado = 'SIN-VER'`)
    const updated_at = sql(`SELECT to_json(updated_at) #>> '{}' FROM public.product_stock WHERE id = '${id}'`)
    const error = 'Para cambiar, confirmar o eliminar un conteo tu cuenta también tiene que poder ver el inventario'
    for (const init of [{ ...post({ unidades: 9, updated_at }), method: 'PATCH' },
      { ...post({ confirmado_por: true, updated_at }), method: 'PATCH' }, { method: 'DELETE' }]) {
      const refused = await admin(`/api/inventory/${id}`, init)
      assert.deepEqual([refused.status, await refused.json()], [403, { error }])
    }
    assert.equal(sql(`SELECT unidades FROM public.product_stock WHERE id = '${id}'`), '3')
  } finally {
    sql(`DELETE FROM public.product_stock WHERE etiquetado = 'SIN-VER'`)
  }
})

test('when the permissions cannot be read, nothing is shown and it is not called a refusal', async () => {
  const viewer = await signIn('viewer')
  for (const name of ['get_my_permissions', 'current_user_hierarchy_level']) {
    const definition = sql(`SELECT pg_get_functiondef('public.${name}()'::regprocedure)`)
    const returns = sql(`SELECT pg_get_function_result('public.${name}()'::regprocedure)`)
    sql(`CREATE OR REPLACE FUNCTION public.${name}() RETURNS ${returns} LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
         AS $f$ BEGIN RAISE EXCEPTION 'synthetic'; END $f$`)
    try {
      for (const path of [`/api/pieces/${inRack}`, '/api/inventory', `/api/racks/${rackId}`, '/movimientos/csv', '/api/access']) {
        const response = await viewer(path)
        assert.deepEqual([response.status, await response.json()],
          [503, { error: 'No se pudo comprobar tu permiso. Intenta de nuevo.' }], `${name} ${path}`)
      }
      for (const path of ['/lista-inventario', `/p/${inRack}`, '/racks', '/movimientos', '/etiquetas']) {
        const html = await (await viewer(path)).text()
        assert.ok(html.includes('No se pudo comprobar tu permiso'), `${name} ${path}`)
        assert.equal(html.includes(PRODUCT.code) || html.includes('Tu cuenta no puede'), false, `${name} ${path}`)
      }
    } finally {
      sql(definition)
    }
  }
  assert.equal((await viewer(`/api/pieces/${inRack}`)).status, 200)
})

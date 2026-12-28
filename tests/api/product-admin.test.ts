// Productos: /productos and /api/products, with real sessions and the real
// database. Only an installation with its own products (customer B) opens
// them; on the Rhino replay and customer A, administrators included, both are
// refused and nothing else changes.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, afterEach, before, test } from 'node:test'
import { APP, post, signIn, signInCookies, type Role } from './session.ts'
import {
  PRODUCT, actorId, asRole, clearOverrides, isStandalone, keepProducts, overridePermission, printLabels, sql,
} from './fixtures.ts'
import type { Product, ProductErrorBody, ProductSaved } from '../../src/types/products.ts'

const ROLES = ['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer', 'norole'] as const
const userId = (role: Role) => sql(`SELECT id FROM auth.users WHERE email = '${role}@example.test'`)
const patch = (body: unknown): RequestInit => ({ method: 'PATCH', body: JSON.stringify(body) })

/** Everything about products and inventory, as one text: what a refusal must leave as it was. */
const everything = () => sql(`SELECT md5(concat(
  ${isStandalone()
    ? `(SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_products x),
       (SELECT count(*) FROM private.stock_product_changes), (SELECT count(*) FROM private.stock_product_requests),`
    : `(SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.product_codes x),`}
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_pieces x),
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_piece_events x),
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.product_stock x)))`)

type SignedIn = Awaited<ReturnType<typeof signIn>>
/** One request of each kind that changes the catalog, complete and valid. */
const changes = (as: SignedIn, actor: string): [string, () => Promise<Response>][] => [
  ['create', () => as('/api/products', post({
    actor_id: actor, request_id: randomUUID(), sku: 'NO-1', name: '', barcode: null, active: true,
  }))],
  ['edit', () => as(`/api/products/${PRODUCT.id}`, patch({
    actor_id: actor, request_id: randomUUID(), version: 'x', name: 'No', barcode: null, active: true,
  }))],
  ['deactivate', () => as(`/api/products/${PRODUCT.id}/active`, post({
    actor_id: actor, request_id: randomUUID(), version: 'x', active: false,
  }))],
]
const codeOf = async (response: Response) => [response.status, ((await response.json()) as ProductErrorBody).code]
const page = async (as: SignedIn, path = '/productos') => {
  const response = await as(path)
  return { status: response.status, html: (await response.text()).replaceAll('<!-- -->', '') }
}
const NAV_LINK = 'href="/productos"'

if (!isStandalone()) {
  test('nobody administers products here, whatever their role; nothing is written', async () => {
    const before = everything()
    for (const role of ROLES) {
      const as = await signIn(role)
      for (const [name, send] of changes(as, userId(role))) {
        assert.deepEqual(await codeOf(await send()), [403, 'unsupported'], `${role} ${name}`)
      }
      assert.deepEqual(await codeOf(await as('/api/products/access')), [403, 'unsupported'], role)
      const { status, html } = await page(as)
      assert.equal(status, 200)
      assert.ok(html.includes('Los productos no se administran en esta instalación.'), role)
      assert.ok(!html.includes(PRODUCT.code) && !html.includes('Agregar producto'), role)
      assert.ok(!html.includes(NAV_LINK), `${role}: no link in the bar`)
    }
    assert.equal(everything(), before)
  })

  test('choosing and printing products works as before', async () => {
    const as = await signIn('admin')
    const found = await (await as('/api/inventory/search?q=RQ0000')).json()
    assert.deepEqual(found.results.map(({ code }: { code: string }) => code), [PRODUCT.code])
    const printed = await as('/api/labels', post({
      actor_id: actorId('admin'), product_code_id: PRODUCT.id, quantity: 1, batch_id: randomUUID(),
    }))
    assert.ok(printed.ok, `${printed.status} ${await printed.clone().text()}`)
  })
} else {
  const restore = keepProducts()
  const row = (sku: string) =>
    JSON.parse(sql(`SELECT to_jsonb(p) FROM public.stock_products p WHERE upper(sku) = upper($q$${sku}$q$)`) || 'null')
  /** The product as a manager's screen gets it, with its version. */
  const listed = (sku: string): Product =>
    JSON.parse(asRole('admin', `SELECT public.list_stock_products('${sku}', 'all', NULL, 1) -> 'items' -> 0`))
  const audit = (sku: string) =>
    sql(`SELECT string_agg(operation || ':' || actor_email, ',' ORDER BY id) FROM private.stock_product_changes WHERE sku = '${sku}'`)
  const manager = await signIn('admin')
  const actor = actorId('admin')

  const create = (over: Record<string, unknown> = {}, as = manager) => as('/api/products', post({
    actor_id: actor, request_id: randomUUID(), name: '', barcode: null, active: true, ...over,
  }))
  const created = async (over: Record<string, unknown>) => {
    const response = await create(over)
    assert.equal(response.status, 201, await response.clone().text())
    return ((await response.json()) as ProductSaved).product
  }
  const edit = (product: Product, over: Record<string, unknown> = {}) => {
    const { name, barcode, active, version } = product
    return manager(`/api/products/${product.id}`, patch({
      actor_id: actor, request_id: randomUUID(), version, name, barcode, active, ...over,
    }))
  }
  const setActive = (product: Product, active: boolean, over: Record<string, unknown> = {}) =>
    manager(`/api/products/${product.id}/active`, post({
      actor_id: actor, request_id: randomUUID(), version: product.version, active, ...over,
    }))
  const saved = async (response: Response) => {
    assert.equal(response.status, 200, await response.clone().text())
    return (await response.json()) as ProductSaved
  }

  const reset = () => {
    sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
    clearOverrides()
    restore()
  }
  before(reset)
  afterEach(clearOverrides)
  after(reset)

  test('codes and barcodes are text: zeros, case and spaces inside stay', async () => {
    const response = await create({ sku: '  000777 ', name: ' Parabrisas  ñandú ', barcode: '0075012345678' })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const { result, product } = (await response.json()) as ProductSaved
    assert.deepEqual([result, product.sku, product.name, product.barcode, product.active],
      ['created', '000777', 'Parabrisas  ñandú', '0075012345678', true])
    assert.deepEqual([row('000777').sku, row('000777').barcode], ['000777', '0075012345678'])
    assert.equal((await created({ sku: '777' })).sku, '777', '777 is another product')
    assert.equal((await created({ sku: 'Mixto-aB 1', active: false })).active, false)
    assert.equal(audit('000777'), 'create:admin@example.test')
  })

  test('a code that differs only in case is taken; a barcode has one product', async () => {
    const product = await created({ sku: 'Caso-1', barcode: '0001' })
    const before = everything()
    const again = await create({ sku: 'cASO-1' })
    assert.equal(again.status, 409)
    const body = (await again.json()) as ProductErrorBody
    assert.deepEqual([body.code, body.errors], ['taken', [{ field: 'sku', code: 'taken', product_id: product.id, sku: 'Caso-1' }]])
    const barcode = (await (await create({ sku: 'CASO-2', barcode: ' 0001 ' })).json()) as ProductErrorBody
    assert.deepEqual([barcode.code, barcode.errors?.[0].field, barcode.errors?.[0].sku], ['taken', 'barcode', 'Caso-1'])
    assert.equal(everything(), before)
    assert.equal((await created({ sku: 'CASO-3', barcode: '1' })).barcode, '1', '1 is not 0001')
  })

  test('the database says which fields are wrong, all at once', async () => {
    const before = everything()
    const response = await create({ sku: '  ', name: 'n'.repeat(301), barcode: 'b'.repeat(65) })
    assert.equal(response.status, 400)
    const { code, errors } = (await response.json()) as ProductErrorBody
    assert.equal(code, 'invalid')
    assert.deepEqual(errors!.map((error) => `${error.field}:${error.code}`).sort(), ['barcode:too_long', 'name:too_long', 'sku:required'])
    const invisible = (await (await create({ sku: 'A\u200bB' })).json()) as ProductErrorBody
    assert.deepEqual(invisible.errors?.map((error) => `${error.field}:${error.code}`), ['sku:invalid_characters'])
    assert.equal(everything(), before)
    assert.equal((await created({ sku: 'L'.repeat(64), name: 'n'.repeat(300), barcode: 'b'.repeat(64) })).sku.length, 64)
  })

  test('an edit replaces the name and barcode; empty ones are cleared; the rest stays', async () => {
    const { id } = await created({ sku: 'EDIT-1', name: 'Uno', barcode: '0100' })
    sql(`UPDATE public.stock_products SET metadata = '{"origen": "x"}' WHERE id = '${id}'`)
    const product = listed('EDIT-1')
    assert.equal(product.id, id)
    const { created_at } = row('EDIT-1')
    const renamed = await saved(await edit(product, { name: 'Dos' }))
    assert.deepEqual([renamed.result, renamed.product.name, renamed.product.barcode], ['updated', 'Dos', '0100'])
    const cleared = await saved(await edit(renamed.product, { name: '', barcode: null }))
    assert.deepEqual([cleared.product.name, cleared.product.barcode], ['', null])
    const same = await saved(await edit(cleared.product))
    assert.equal(same.result, 'unchanged')
    assert.equal(same.product.updated_at, cleared.product.updated_at)
    const stored = row('EDIT-1')
    assert.deepEqual([stored.id, stored.sku, stored.metadata, stored.created_at], [id, 'EDIT-1', { origen: 'x' }, created_at])
    assert.equal(audit('EDIT-1'), 'create:admin@example.test,edit:admin@example.test,edit:admin@example.test')
  })

  test('two people edit the same product: the second is told, with what it is now', async () => {
    const product = await created({ sku: 'DOS-1', name: 'Original' })
    const [one, two] = await Promise.all([edit(product, { name: 'De una' }), edit(product, { name: 'De otra' })])
    assert.deepEqual([one.status, two.status].sort(), [200, 409])
    const winner = (await (one.ok ? one : two).json()) as ProductSaved
    const loser = (await (one.ok ? two : one).json()) as ProductErrorBody
    assert.equal(loser.code, 'stale_version')
    assert.deepEqual(loser.current, winner.product)
    assert.equal(row('DOS-1').name, winner.product.name)
    assert.deepEqual(await codeOf(await setActive(product, false)), [409, 'stale_version'])
    assert.equal(row('DOS-1').active, true)
  })

  test('the same request twice is done once and answered the same; with other data it is refused', async () => {
    const request = { sku: 'REPITE-1', name: 'Una vez', request_id: randomUUID() }
    const [first, second] = await Promise.all([create(request), create(request)])
    assert.deepEqual([first.status, second.status], [201, 201])
    const answer = (await first.json()) as ProductSaved
    assert.deepEqual(await second.json(), answer)
    assert.equal(audit('REPITE-1'), 'create:admin@example.test')
    assert.deepEqual(await codeOf(await create({ ...request, name: 'Otra' })), [409, 'request_reused'])

    const off = { request_id: randomUUID() }
    const deactivated = await saved(await setActive(answer.product, false, off))
    await saved(await setActive(deactivated.product, true))
    // The answer that got lost arrives late: it must not deactivate it again.
    assert.deepEqual(await saved(await setActive(answer.product, false, off)), deactivated)
    assert.equal(row('REPITE-1').active, true)
  })

  test('an inactive product leaves the search and new labels until it is reactivated', async () => {
    const product = await created({ sku: 'ACTIVO-1', name: 'Se apaga' })
    const editor = await signIn('editor')
    const offered = async () =>
      ((await (await editor('/api/inventory/search?q=ACTIVO-1')).json()) as { count: number }).count
    const print = () => editor('/api/labels', post({
      actor_id: actorId('editor'), product_code_id: product.id, quantity: 1, batch_id: randomUUID(),
    }))
    assert.equal(await offered(), 1)
    assert.ok((await print()).ok)
    const off = await saved(await setActive(product, false))
    assert.equal(off.product.active, false)
    assert.equal(await offered(), 0)
    assert.ok((await print()).status >= 400)
    assert.equal(sql(`SELECT count(*) FROM public.stock_pieces WHERE etiquetado = 'ACTIVO-1'`), '1')
    await saved(await setActive(off.product, true))
    assert.equal(await offered(), 1)
    assert.ok((await print()).ok)
  })

  test('who may: a role, a grant or a denial, asked again on every request', async () => {
    overridePermission('viewer', 'manage.products', true)
    overridePermission('super_admin', 'manage.products', false)
    const before = everything()
    for (const role of ROLES) {
      const as = await signIn(role)
      const may = role === 'admin' || role === 'viewer'
      const access = await as('/api/products/access')
      const { status, html } = await page(as)
      assert.equal(status, 200)
      assert.equal(html.includes(NAV_LINK), may, `${role}: link in the bar`)
      if (may) {
        assert.deepEqual([access.status, await access.json()], [200, { actor_id: userId(role) }])
        assert.ok(html.includes('Agregar producto') && html.includes(PRODUCT.code), role)
        continue
      }
      assert.deepEqual(await codeOf(access), [403, 'forbidden'], role)
      assert.ok(html.includes('Tu cuenta no puede administrar los productos.'), role)
      assert.ok(!html.includes(PRODUCT.code), `${role}: no product in the page`)
      for (const [name, send] of changes(as, userId(role))) {
        assert.deepEqual(await codeOf(await send()), [403, 'forbidden'], `${role} ${name}`)
      }
    }
    for (const [path, init] of [
      ['/api/products', post({})], [`/api/products/${PRODUCT.id}`, patch({})],
      [`/api/products/${PRODUCT.id}/active`, post({})], ['/api/products/access', {}], ['/productos', {}],
    ] as const) {
      const anonymous = await fetch(APP + path, { redirect: 'manual', ...init })
      assert.ok([401, 307].includes(anonymous.status), `signed out ${path}: ${anonymous.status}`)
      assert.ok(!(await anonymous.text()).includes(PRODUCT.code))
    }
    assert.equal(everything(), before)

    // The same signed-in session, once the grant is gone.
    const viewer = await signIn('viewer')
    const request = { actor_id: userId('viewer'), sku: 'VIEWER-1' }
    assert.equal((await create(request, viewer)).status, 201)
    clearOverrides()
    assert.deepEqual(await codeOf(await create({ ...request, sku: 'VIEWER-2' }, viewer)), [403, 'forbidden'])
    assert.equal(row('VIEWER-2'), null)
  })

  test('administering products gives no right over the inventory, in the app or in the database', async () => {
    overridePermission('viewer', 'manage.products', true)
    const viewer = await signIn('viewer')
    assert.equal((await viewer('/api/products/access')).status, 200, 'may administer products')
    const actor_id = userId('viewer')
    const [piece] = printLabels(1)
    const area = sql('SELECT min(id) FROM public.stock_areas')
    const rack = sql('SELECT min(id) FROM public.stock_racks')
    const counted = sql('SELECT min(id::text) FROM public.product_stock')
    const before = everything()
    const id = randomUUID()
    for (const [path, init] of [
      ['/api/inventory/search?q=RQ', {}],
      ['/api/inventory', post({ etiquetado: PRODUCT.code, ubicacion: 'A14', unidades: 1 })],
      [`/api/inventory/${counted}`, patch({ unidades: 9 })],
      [`/api/inventory/${counted}`, { method: 'DELETE' }],
      ['/api/labels', post({ actor_id, product_code_id: PRODUCT.id, quantity: 1, batch_id: id })],
      [`/api/labels/${piece}/correct`, post({ product_code_id: PRODUCT.id, scan_id: id })],
      [`/api/labels/${piece}/reprint`, post({ scan_id: id })],
      [`/api/labels/${piece}/cancel`, post({ scan_id: id })],
      ['/api/pieces/register', post({ actor_id, product_code_id: PRODUCT.id, rack: 'A14', request_id: id })],
      ['/api/pieces/in', post({ actor_id, piece_id: piece, rack: 'A14', scan_id: id })],
      ['/api/pieces/pick-up', post({ actor_id, piece_ids: [piece], scan_id: id })],
      ['/api/pieces/put-down', post({ actor_id, piece_ids: [piece], rack: 'A14', scan_id: id })],
      ['/api/pieces/out', post({ actor_id, piece_ids: [piece], reason: 'sold', scan_id: id })],
      ['/api/areas', post({ name: 'ZZ' })],
      ['/api/racks', post({ area_id: Number(area), names: ['ZZ9'] })],
      [`/api/racks/${rack}`, { method: 'DELETE' }],
    ] as const) {
      assert.equal((await viewer(path, init)).status, 403, `${(init as RequestInit).method ?? 'GET'} ${path}`)
    }
    for (const call of [
      `public.print_stock_labels('${PRODUCT.id}', 1, gen_random_uuid())`,
      `public.scan_stock_piece_in(${piece}, 'A14', gen_random_uuid())`,
      `public.pick_up_stock_pieces(ARRAY[${piece}]::bigint[], gen_random_uuid())`,
    ]) {
      assert.throws(() => asRole('viewer', `SELECT ${call}`), call)
    }
    const { html } = await page(viewer)
    for (const section of ['/racks', '/etiquetas', '/movimientos']) assert.ok(!html.includes(`href="${section}"`), section)
    assert.equal(everything(), before)
  })

  test('only from this app, only for the account that started it, only complete', async () => {
    const before = everything()
    const body = { request_id: randomUUID(), sku: 'NO-2', name: '', barcode: null, active: true }
    const cookie = async (origin: string) => {
      const header = (await signInCookies('admin')).map(({ name, value }) => `${name}=${encodeURIComponent(value)}`).join('; ')
      return fetch(`${APP}/api/products`, {
        redirect: 'manual', method: 'POST', body: JSON.stringify({ actor_id: actor, ...body }),
        headers: { cookie: header, origin, 'content-type': 'text/plain' },
      })
    }
    for (const origin of ['https://malicioso.example', 'null', APP.replace(/\d+$/, '9999')]) {
      assert.deepEqual(await codeOf(await cookie(origin)), [403, 'cross_origin'], origin)
    }
    assert.deepEqual(await codeOf(await create({ ...body, actor_id: actorId('editor') })), [409, 'session_changed'])
    assert.deepEqual(await codeOf(await create({ ...body, actor_id: undefined })), [409, 'session_changed'])

    for (const over of [
      { request_id: 'x' }, { request_id: undefined }, { sku: 777 }, { sku: undefined }, { sku: 'A\0B' }, { sku: 'A\ud800' },
      { name: undefined }, { name: 5 }, { barcode: undefined }, { barcode: 7501 }, { active: 'false' }, { active: undefined },
    ]) {
      assert.deepEqual(await codeOf(await create({ ...body, ...over })), [400, 'invalid_request'], JSON.stringify(over))
    }
    assert.deepEqual(await codeOf(await manager('/api/products', { method: 'POST', body: '{' })), [400, 'invalid_request'])
    assert.deepEqual(await codeOf(await manager('/api/products', post([]))), [400, 'invalid_request'])
    const product = { id: PRODUCT.id, version: 'x', name: 'n', barcode: null, active: true } as Product
    assert.deepEqual(await codeOf(await edit(product, { sku: 'OTRO' })), [400, 'invalid_request'], 'codes never change')
    assert.deepEqual(await codeOf(await edit({ ...product, id: 'x' })), [400, 'invalid_request'])
    assert.deepEqual(await codeOf(await edit({ ...product, id: randomUUID() })), [404, 'not_found'])
    assert.equal(everything(), before)
    assert.equal((await cookie(APP)).status, 201, 'the same request from this app')
  })

  test('the page finds by code, name or barcode, by state, and pages past 1,000 without gaps', async () => {
    reset()
    sql(`INSERT INTO public.stock_products (sku, name, barcode, active)
         SELECT 'VOL-' || lpad(n::text, 5, '0'), 'Volumen ' || n, 'V' || lpad(n::text, 7, '0'), n % 10 <> 0
         FROM generate_series(1, 1205) n`)
    const search = async (query: string) => {
      const { html } = await page(manager, `/productos?${query}`)
      return {
        html,
        skus: [...html.matchAll(/aria-label="Editar ([^"]+)"/g)].map(([, sku]) => sku),
        next: html.match(/href="(\/productos\?[^"]*despues=[^"]*)"/)?.[1].replaceAll('&amp;', '&'),
      }
    }
    assert.deepEqual((await search('q=ceros')).skus, ['000123', '123'])
    assert.deepEqual((await search('q=7501234567890')).skus, ['000123'])
    assert.deepEqual((await search('q=old&estado=inactivos')).skus, ['OLD-1'])
    assert.deepEqual((await search('q=old&estado=activos')).skus, [])
    assert.deepEqual((await search('q=PCT%25')).skus, ['PCT%1'])
    assert.ok((await search('q=ZZZ')).html.includes('Ningún producto coincide'))
    assert.ok((await search(`q=${'A'.repeat(101)}`)).html.includes('La búsqueda puede tener hasta 100 caracteres'))

    const seen: string[] = []
    let query: string | undefined = 'q=VOL-'
    while (query !== undefined) {
      const { skus, next, html } = await search(query)
      if (seen.length === 0) assert.ok(html.includes('1,205 productos'))
      seen.push(...skus)
      // Somebody adds one before the place already read: nothing moves.
      if (seen.length === 50) sql(`INSERT INTO public.stock_products (sku) VALUES ('VOL-00000')`)
      query = next?.split('?')[1]
    }
    assert.equal(seen.length, 1205)
    assert.deepEqual(seen, [...new Set(seen)].sort())
  })

  test('without the capability in the database, the section closes and the rest works', async () => {
    const as = await signIn('super_admin')
    const works = async (label: string, reason: string, status: number, code: string) => {
      assert.deepEqual(await codeOf(await as('/api/products/access')), [status, code], label)
      const before = everything()
      for (const [name, send] of changes(as, actorId('super_admin'))) {
        assert.deepEqual(await codeOf(await send()), [status, code], `${label}: ${name}`)
      }
      assert.equal(everything(), before)
      const { html } = await page(as)
      assert.ok(html.includes(reason), `${label}: says why`)
      assert.ok(!html.includes(PRODUCT.code) && !html.includes(NAV_LINK), label)
      for (const path of ['/racks', '/etiquetas', '/lista-inventario', '/movimientos']) {
        const other = await page(as, path)
        assert.equal(other.status, 200, `${label}: ${path}`)
        assert.ok(other.html.includes('href="/etiquetas"') && !other.html.includes(NAV_LINK), `${label}: ${path}`)
      }
      assert.equal((await as('/api/inventory/search?q=RQ0000')).status, 200, label)
    }

    // It fails: nobody can tell.
    const definition = sql(`SELECT pg_get_functiondef('public.stock_product_admin_capabilities()'::regprocedure)`)
    sql(`CREATE OR REPLACE FUNCTION public.stock_product_admin_capabilities() RETURNS jsonb
         LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$ BEGIN RAISE EXCEPTION 'synthetic'; END $$`)
    try {
      await works('failing', 'No se pudo comprobar tu permiso', 503, 'unavailable')
    } finally {
      sql(definition)
    }

    // The installation's record names another product source.
    sql(`UPDATE private.stock_module_state SET product_source = 'rhino'`)
    try {
      await works('another source', 'Los productos no se administran en esta instalación.', 403, 'unsupported')
    } finally {
      sql(`UPDATE private.stock_module_state SET product_source = 'standalone'`)
    }

    // Part of what the migration installs is gone.
    sql('ALTER TABLE private.stock_product_previews RENAME TO stock_product_previews_away')
    try {
      await works('inconsistent', 'La administración de productos no está disponible', 403, 'inconsistent')
    } finally {
      sql('ALTER TABLE private.stock_product_previews_away RENAME TO stock_product_previews')
    }

    // A database from before the migration (Phase 2): there is no such function.
    const answers = async (status: number) => {
      for (let i = 0; i < 50; i++) {
        if ((await as('/api/products/access')).status === status) return
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    sql(`ALTER FUNCTION public.stock_product_admin_capabilities() RENAME TO stock_product_admin_capabilities_away;
         NOTIFY pgrst, 'reload schema'`)
    try {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await works('missing', 'Los productos no se administran en esta instalación.', 403, 'unsupported')
    } finally {
      sql(`ALTER FUNCTION public.stock_product_admin_capabilities_away() RENAME TO stock_product_admin_capabilities;
           NOTIFY pgrst, 'reload schema'`)
      await answers(200)
    }
    assert.equal((await as('/api/products/access')).status, 200)
  })
}

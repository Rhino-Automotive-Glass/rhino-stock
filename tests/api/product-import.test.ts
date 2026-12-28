// Importing products from a file: /productos/importar, the templates and
// /api/products/import, with real sessions, real files and the real database.
// Only customer B has it; the Rhino replay and customer A refuse it.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, before, test } from 'node:test'
import { TEMPLATE_LIMITS } from '../../scripts/import-templates.ts'
import { APP, labelOf, post, signIn, signInCookies, type Role } from './session.ts'
import {
  PRODUCT, actorId, asRole, clearOverrides, isStandalone, keepProducts, overridePermission, printLabels, sql,
} from './fixtures.ts'
import { BAD_CELLS, BAD_FILES, HEADERS, book, csv } from '../import/cases.ts'
import type { ImportDiscarded, ImportPreview, ImportReceipt, ProductErrorBody } from '../../src/types/products.ts'

type SignedIn = Awaited<ReturnType<typeof signIn>>
type Format = 'csv' | 'xlsx'
const ROLES = ['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer', 'norole'] as const
const userId = (role: Role) => sql(`SELECT id FROM auth.users WHERE email = '${role}@example.test'`)

/** Everything about products, their record and the inventory, as one text. */
const everything = () => sql(`SELECT md5(concat(
  ${isStandalone()
    ? `(SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_products x),
       (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM private.stock_product_changes x),
       (SELECT count(*) FROM private.stock_product_requests),`
    : `(SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.product_codes x),`}
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_pieces x),
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_piece_events x),
  (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.product_stock x)))`)

const upload = (as: SignedIn, actor: string, format: string, body: Uint8Array | ReadableStream, more = {}) =>
  as(`/api/products/import/preview?actor_id=${actor}&format=${format}`, { method: 'POST', body: body as BodyInit, ...more })
const confirm = (as: SignedIn, actor: string, preview: Pick<ImportPreview, 'preview_id' | 'digest'>, over = {}) =>
  as('/api/products/import/confirm', post({
    actor_id: actor, request_id: randomUUID(), preview_id: preview.preview_id, digest: preview.digest, ...over,
  }))
const discard = (as: SignedIn, actor: string, preview_id: unknown) =>
  as('/api/products/import/discard', post({ actor_id: actor, preview_id }))
const refusalOf = async (response: Response) => {
  const { code, problem } = (await response.json()) as ProductErrorBody
  return [response.status, code, ...(problem ? [problem] : [])]
}
const GOOD: Record<Format, Buffer> = {
  csv: csv(HEADERS.join(), 'NO-1,Uno,,sí'),
  xlsx: book([['NO-1', 'Uno', null, 'sí']]),
}
const NOWHERE = { preview_id: randomUUID(), digest: 'a'.repeat(64) }

if (!isStandalone()) {
  test('nobody imports products here, whatever their role; nothing is written', async () => {
    const before = everything()
    for (const role of ROLES) {
      const as = await signIn(role)
      const actor = userId(role)
      for (const format of ['csv', 'xlsx'] as const) {
        assert.deepEqual(await refusalOf(await upload(as, actor, format, GOOD[format])), [403, 'unsupported'], `${role} ${format}`)
      }
      assert.deepEqual(await refusalOf(await confirm(as, actor, NOWHERE)), [403, 'unsupported'], role)
      assert.deepEqual(await refusalOf(await discard(as, actor, NOWHERE.preview_id)), [403, 'unsupported'], role)
      const response = await as('/productos/importar')
      const html = await response.text()
      assert.equal(response.status, 200)
      assert.ok(html.includes('Los productos no se administran en esta instalación.'), role)
      assert.ok(!html.includes('type="file"') && !html.includes('/plantillas/'), role)
    }
    assert.equal(everything(), before)
  })
} else {
  const restore = keepProducts()
  const row = (sku: string) =>
    JSON.parse(sql(`SELECT to_jsonb(p) FROM public.stock_products p WHERE sku = $q$${sku}$q$`) || 'null')
  const previews = () => Number(sql('SELECT count(*) FROM private.stock_product_previews'))
  const audit = (requestId: string) =>
    sql(`SELECT string_agg(sku, ',' ORDER BY sku COLLATE "C") FROM private.stock_product_changes WHERE operation = 'import' AND request_id = '${requestId}'`)
  const manager = await signIn('admin')
  const actor = actorId('admin')

  const reviewed = async (format: Format, bytes: Uint8Array) => {
    const response = await upload(manager, actor, format, bytes)
    assert.equal(response.status, 200, await response.clone().text())
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    return (await response.json()) as ImportPreview
  }
  const imported = async (response: Response) => {
    assert.equal(response.status, 200, await response.clone().text())
    return (await response.json()) as ImportReceipt
  }
  const importCsv = async (...lines: string[]) =>
    imported(await confirm(manager, actor, await reviewed('csv', csv(HEADERS.join(), ...lines))))
  const counts = ({ rows, create, update, unchanged, invalid }: ImportPreview['totals']) => [rows, create, update, unchanged, invalid]

  const reset = () => {
    sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
    clearOverrides()
    restore()
  }
  before(reset)
  afterEach(reset)

  for (const format of ['csv', 'xlsx'] as const) {
    test(`the ${format} template: downloaded, imported, and imported again without a change`, async () => {
      const served = await manager(`/plantillas/importar-productos.${format}`)
      assert.equal(served.status, 200)
      const bytes = Buffer.from(await served.arrayBuffer())
      assert.ok(bytes.equals(readFileSync(`public/plantillas/importar-productos.${format}`)), 'the committed file')

      const before = everything()
      const preview = await reviewed(format, bytes)
      assert.equal(preview.valid, true)
      assert.equal(everything(), before, 'a preview changes no product')
      const receipt = await imported(await confirm(manager, actor, preview))
      assert.equal(receipt.result, 'applied')
      const names = ['000123', '123', 'EJEMPLO-A'].map((sku) => [row(sku).name, row(sku).barcode, row(sku).active])
      assert.deepEqual(names, [
        ['EJEMPLO: con ceros, es otro producto que 123', '0750000000017', true],
        ['EJEMPLO: sin código de barras, "chico"', null, true],
        ['', null, false],
      ])

      const done = JSON.stringify(['000123', '123', 'EJEMPLO-A'].map(row))
      const again = await reviewed(format, bytes)
      assert.deepEqual(counts(again.totals), [3, 0, 0, 3, 0])
      assert.equal((await imported(await confirm(manager, actor, again))).result, 'unchanged')
      assert.equal(
        sql(`SELECT count(*) FROM private.stock_product_changes`), String(preview.totals.create + preview.totals.update),
        'no new record')
      assert.equal(JSON.stringify(['000123', '123', 'EJEMPLO-A'].map(row)), done, 'not even its date')
    })
  }

  test('what the template says of the limits is what the database has', () => {
    const { limits } = JSON.parse(asRole('admin', 'SELECT public.stock_product_admin_capabilities()'))
    assert.deepEqual(TEMPLATE_LIMITS, {
      rows: limits.max_rows, sku: limits.sku_length, name: limits.name_length, barcode: limits.barcode_length,
    })
  })

  test('new, changed and equal rows in one file; the rest of the catalog, its data and its labels stay', async () => {
    const [piece] = printLabels(1)
    sql(`UPDATE public.stock_products SET metadata = '{"origen": "x"}', barcode = '0001' WHERE sku = 'ABC-100'`)
    await importCsv('EQ-1,Igual,0002,sí', 'OFF-1,Se apaga,,sí', 'ON-1,Se prende,,no')
    const products = () => JSON.parse(sql(`SELECT jsonb_object_agg(sku, to_jsonb(p)) FROM public.stock_products p`))
    const history = () => sql(`SELECT md5(concat(
      (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_pieces x),
      (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_piece_events x)))`)
    const before = products()
    const pieces = history()

    const lines = [
      ['NUEVO-1', 'Ñandú, "azul"', '0750', 'sí'], ['nuevo-2', '', '', 'no'], ['abc-100', '', '', 'sí'],
      ['EQ-1', 'Igual', '0002', 'SI'], ['off-1', 'Se apaga', '', 'no'], ['ON-1', 'Prendido', '', 'sí'],
      ['RQ00003GT', 'Otro nombre', '', 'sí'],
    ]
    const quoted = lines.map((line) => line.map((cell) => `"${cell.replace(/"/g, '""')}"`).join())
    const preview = await reviewed('xlsx', book(lines))
    const same = await reviewed('csv', csv(HEADERS.join(), ...quoted))
    assert.deepEqual([same.totals, same.rows], [preview.totals, preview.rows], 'both formats, one preview')
    const { totals, rows } = preview
    assert.deepEqual(counts(totals), [7, 2, 4, 1, 0])
    assert.deepEqual([totals.activate, totals.deactivate, totals.clear_name >= 1, totals.clear_barcode], [1, 1, true, 1])
    assert.deepEqual(rows.map(({ row, action }) => [row, action]), [
      [2, 'create'], [3, 'create'], [4, 'update'], [5, 'unchanged'], [6, 'update'], [7, 'update'], [8, 'update'],
    ])
    assert.deepEqual(rows[2].before, { name: before['ABC-100'].name, barcode: '0001', active: true })
    assert.deepEqual(rows[2].after, { name: '', barcode: null, active: true })
    assert.deepEqual(rows[5].changes.sort(), ['active', 'name'])
    assert.ok(!JSON.stringify(rows).includes('version') && !JSON.stringify(rows).includes('product_id'))

    const request_id = randomUUID()
    const receipt = await imported(await confirm(manager, actor, same, { request_id }))
    assert.equal(receipt.reference, request_id)
    assert.deepEqual(receipt.totals, totals)
    const now = products()
    for (const sku of Object.keys(before)) {
      if (['ABC-100', 'OFF-1', 'ON-1', 'RQ00003GT'].includes(sku)) continue
      assert.deepEqual(now[sku], before[sku], `${sku} is not in the file, or is the same: untouched`)
    }
    assert.deepEqual(
      { ...now['ABC-100'], updated_at: null },
      { ...before['ABC-100'], name: '', barcode: null, updated_at: null }, 'same id, code as it was, data kept')
    assert.deepEqual([now['OFF-1'].active, now['ON-1'].active, now['ON-1'].name], [false, true, 'Prendido'])
    assert.deepEqual([now['NUEVO-1'].name, now['NUEVO-1'].barcode, now['nuevo-2'].active], ['Ñandú, "azul"', '0750', false])
    assert.equal(audit(request_id), 'ABC-100,NUEVO-1,OFF-1,ON-1,RQ00003GT,nuevo-2')
    assert.equal(history(), pieces, 'labels already printed keep the text they had')
    assert.equal(sql(`SELECT etiquetado FROM public.stock_pieces WHERE id = ${piece}`), PRODUCT.code)
  })

  test('imported products work at once: searched, printed, found by their label', async () => {
    await importCsv('000777,Con ceros,0750000000777,sí', '777,Sin ceros,,sí', 'APAGADO-1,,,no')
    const editor = await signIn('editor')
    const search = async (q: string) =>
      ((await (await editor(`/api/inventory/search?q=${q}`)).json()) as { results: { id: string; code: string }[] }).results
    assert.deepEqual((await search('777')).map(({ code }) => code), ['777'])
    assert.deepEqual((await search('000777')).map(({ code }) => code), ['000777'])
    assert.deepEqual(await search('APAGADO'), [])
    const print = (sku: string) => editor('/api/labels', post({
      actor_id: actorId('editor'), product_code_id: row(sku).id, quantity: 2, batch_id: randomUUID(),
    }))
    assert.ok((await print('000777')).ok)
    assert.ok((await print('APAGADO-1')).status >= 400)
    const [piece] = sql(`SELECT id FROM public.stock_pieces WHERE etiquetado = '000777' ORDER BY id`).split('\n').map(Number)
    const page = await editor(new URL(labelOf(piece)).pathname)
    assert.equal(page.status, 200)
    assert.ok((await page.text()).includes('000777'))
    await importCsv('000777,Con ceros,0750000000777,no')
    assert.deepEqual(await search('000777'), [])
    assert.equal(sql(`SELECT count(*) FROM public.stock_pieces WHERE etiquetado = '000777'`), '2')
  })

  test('every bad file is refused whole, says why, and leaves nothing behind', async () => {
    const before = everything()
    for (const { name, format, bytes, problem } of BAD_FILES) {
      const response = await upload(manager, actor, format, bytes())
      const status = ['too_large', 'too_expanded'].includes(problem) ? 413 : 400
      assert.deepEqual(await refusalOf(response), [status, 'invalid_file', problem], name)
    }
    assert.deepEqual([everything(), previews()], [before, 0])
  })

  test('one bad cell, even in the last row, blocks the whole file', async () => {
    const before = everything()
    for (const { name, cells, field, code, cell } of BAD_CELLS) {
      const preview = await reviewed('xlsx', book([['IMP-1', 'Bien', null, 'sí'], cells]))
      assert.deepEqual([preview.valid, preview.preview_id, preview.digest], [false, null, null], name)
      assert.deepEqual(counts(preview.totals), [2, 1, 0, 0, 1], name)
      assert.deepEqual(preview.rows[1].errors, [{ field, code, cell }], name)
    }
    assert.deepEqual([everything(), previews()], [before, 0])
  })

  test('conflicts are found inside the file and with the catalog, by row of the file', async () => {
    const before = everything()
    const { valid, rows, totals } = await reviewed('csv', csv(
      HEADERS.join(), 'DUP-1,,0900,sí', '', 'dup-1 ,,0901,sí', 'DUP-2,"dos', 'líneas",0900,sí', 'DUP-3,,7501234567890,sí',
      ',,,', '  ,Sin código,,sí', `${'L'.repeat(65)},${'n'.repeat(301)},${'b'.repeat(65)},`, 'BIEN-1,,,no'))
    assert.equal(valid, false)
    assert.deepEqual(counts(totals), [7, 1, 0, 0, 6])
    const errors = Object.fromEntries(rows.map(({ row, errors }) => [row, errors.map(({ field, code, first_row, sku }) =>
      [field, code, first_row ?? sku].filter((part) => part !== undefined).join(' ')).sort()]))
    assert.deepEqual(errors[2], ['barcode duplicate_in_batch 2', 'sku duplicate_in_batch 2'], 'the first one too')
    assert.deepEqual(errors[4], ['sku duplicate_in_batch 2'])
    assert.deepEqual(errors[5], ['barcode duplicate_in_batch 2'])
    assert.deepEqual(errors[6], ['barcode taken 000123'])
    assert.deepEqual(errors[8], ['sku required'])
    assert.deepEqual(errors[9], ['active required', 'barcode too_long', 'name too_long', 'sku too_long'])
    assert.deepEqual(errors[10], [])
    assert.deepEqual([rows[3].row, rows[3].line], [6, 7], 'the line of the text too, when it is another')
    assert.deepEqual([everything(), previews()], [before, 0])
  })

  test('sizes: exactly the limit is accepted and one more is not, whatever the request declares', async () => {
    const max = 2_000_000
    const filled = (size: number) => {
      const start = csv(HEADERS.join(), 'TAM-1,,,no', '')
      // Blank rows: they weigh, and are not products.
      const text = `${' '.repeat(18_998)}\r\n`.repeat(110).slice(0, size - start.byteLength)
      return Buffer.concat([start, Buffer.from(text)])
    }
    assert.equal(filled(max).byteLength, max)
    assert.deepEqual(counts((await reviewed('csv', filled(max))).totals), [1, 1, 0, 0, 0])
    assert.deepEqual(await refusalOf(await upload(manager, actor, 'csv', filled(max + 1))), [413, 'invalid_file', 'too_large'])

    const cookie = (await signInCookies('admin')).map(({ name, value }) => `${name}=${encodeURIComponent(value)}`).join('; ')
    const streamed = (total: number) => fetch(`${APP}/api/products/import/preview?actor_id=${actor}&format=csv`, {
      method: 'POST',
      headers: { cookie },
      // Sent in pieces: no Content-Length.
      body: new Blob([new Uint8Array(total).fill(32)]).stream(),
      duplex: 'half',
    } as RequestInit)
    for (const total of [max + 1, 3_500_000, 12_000_000]) {
      assert.deepEqual(await refusalOf(await streamed(total)), [413, 'invalid_file', 'too_large'], `${total} bytes`)
    }

    const products = (count: number) => Array.from({ length: count }, (_, n) => [`MIL-${n}`, 'ñ'.repeat(300), `${n}`.padStart(64, '0'), 'sí'])
    const full = await reviewed('xlsx', book(products(1000)))
    assert.deepEqual(counts(full.totals), [1000, 1000, 0, 0, 0])
    assert.equal((await imported(await confirm(manager, actor, full))).totals.create, 1000)
    assert.equal(sql(`SELECT count(*) FROM public.stock_products WHERE sku LIKE 'MIL-%'`), '1000')
    assert.deepEqual(await refusalOf(await upload(manager, actor, 'xlsx', book(products(1001)))), [400, 'invalid_file', 'too_many_rows'])
    // Small as a file, too much text for the database: its limit, not ours.
    const wide = Array.from({ length: 1000 }, () => ['x'.repeat(900), 'y'.repeat(900), 'z'.repeat(900), 'sí'])
    assert.deepEqual(await refusalOf(await upload(manager, actor, 'xlsx', book(wide))), [400, 'invalid_file', 'too_much_text'])
  })

  test('who may: a role, a grant or a denial, asked again when confirming', async () => {
    overridePermission('viewer', 'manage.products', true)
    overridePermission('super_admin', 'manage.products', false)
    const before = everything()
    for (const role of ROLES) {
      const as = await signIn(role)
      const own = userId(role)
      const may = role === 'admin' || role === 'viewer'
      const html = await (await as('/productos/importar')).text()
      assert.equal(html.includes('type="file"') && html.includes('/plantillas/importar-productos.xlsx'), may, role)
      if (may) {
        assert.equal((await upload(as, own, 'csv', GOOD.csv)).status, 200, role)
        continue
      }
      assert.ok(html.includes('Tu cuenta no puede administrar los productos.'), role)
      assert.deepEqual(await refusalOf(await upload(as, own, 'csv', GOOD.csv)), [403, 'forbidden'], role)
      // Before the file is even looked at.
      assert.deepEqual(await refusalOf(await upload(as, own, 'xlsx', Buffer.from('x'))), [403, 'forbidden'], role)
      assert.deepEqual(await refusalOf(await confirm(as, own, NOWHERE)), [403, 'forbidden'], role)
    }
    for (const [path, init] of [
      ['/productos/importar', {}], ['/plantillas/importar-productos.csv', {}], ['/plantillas/importar-productos.xlsx', {}],
      [`/api/products/import/preview?actor_id=${actor}&format=csv`, { method: 'POST', body: GOOD.csv as unknown as BodyInit }],
      ['/api/products/import/confirm', post({})],
    ] as [string, RequestInit][]) {
      const anonymous = await fetch(APP + path, { redirect: 'manual', ...init })
      assert.ok([401, 307].includes(anonymous.status), `signed out ${path}: ${anonymous.status}`)
    }

    // Allowed when it was reviewed and not when it is confirmed, in the same session.
    const viewer = await signIn('viewer')
    const own = userId('viewer')
    const preview = (await (await upload(viewer, own, 'csv', GOOD.csv)).json()) as ImportPreview
    clearOverrides()
    assert.deepEqual(await refusalOf(await confirm(viewer, own, preview)), [403, 'forbidden'])
    assert.equal(everything(), before)

    // Importing gives no right over the inventory.
    overridePermission('viewer', 'manage.products', true)
    assert.equal((await imported(await confirm(viewer, own, preview))).totals.create, 1)
    assert.equal((await viewer('/api/labels', post({
      actor_id: own, product_code_id: row('NO-1').id, quantity: 1, batch_id: randomUUID(),
    }))).status, 403)
  })

  test('only from this app, only for the account that started it, only complete', async () => {
    const before = everything()
    const preview = await reviewed('csv', GOOD.csv)
    const cookie = (await signInCookies('admin')).map(({ name, value }) => `${name}=${encodeURIComponent(value)}`).join('; ')
    const elsewhere = (path: string, body: BodyInit) => fetch(APP + path, {
      method: 'POST', headers: { cookie, origin: 'https://malicioso.example', 'content-type': 'text/plain' }, body,
    })
    assert.deepEqual(await refusalOf(await elsewhere(`/api/products/import/preview?actor_id=${actor}&format=csv`, GOOD.csv as unknown as BodyInit)), [403, 'cross_origin'])
    const complete = { actor_id: actor, request_id: randomUUID(), preview_id: preview.preview_id, digest: preview.digest }
    assert.deepEqual(await refusalOf(await elsewhere('/api/products/import/confirm', JSON.stringify(complete))), [403, 'cross_origin'])

    for (const other of [actorId('editor'), '', 'x']) {
      assert.deepEqual(await refusalOf(await upload(manager, other, 'csv', GOOD.csv)), [409, 'session_changed'])
      assert.deepEqual(await refusalOf(await confirm(manager, other, preview)), [409, 'session_changed'])
    }
    for (const format of ['', 'xls', 'xlsm', 'CSV', 'constructor']) {
      assert.deepEqual(await refusalOf(await upload(manager, actor, format, GOOD.csv)), [400, 'invalid_file', 'wrong_type'], format)
    }
    for (const over of [
      { request_id: 'x' }, { request_id: undefined }, { preview_id: 5 }, { preview_id: undefined }, { digest: undefined },
      { digest: ['x'] }, { digest: 'A\0' },
    ]) {
      assert.deepEqual(await refusalOf(await confirm(manager, actor, preview, over)), [400, 'invalid_request'], JSON.stringify(over))
    }
    assert.equal(everything(), before)
  })

  test('a preview is confirmed as it was reviewed, by who reviewed it, in time', async () => {
    const preview = await reviewed('csv', GOOD.csv)
    const before = everything()
    assert.deepEqual(await refusalOf(await confirm(manager, actor, { ...preview, digest: 'f'.repeat(64) })), [409, 'preview_mismatch'])
    assert.deepEqual(await refusalOf(await confirm(manager, actor, { ...preview, preview_id: randomUUID() })), [409, 'preview_unavailable'])
    const boss = await signIn('super_admin')
    assert.deepEqual(await refusalOf(await confirm(boss, actorId('super_admin'), preview)), [409, 'preview_unavailable'], "another person's")
    // What the request says of the rows is not read.
    const receipt = await imported(await confirm(manager, actor, preview, { rows: [{ sku: 'COLADO', name: '', barcode: null, active: true }] }))
    assert.deepEqual([receipt.totals.create, row('COLADO'), row('NO-1').name], [1, null, 'Uno'])

    const late = await reviewed('csv', csv(HEADERS.join(), 'TARDE-1,,,sí'))
    sql(`UPDATE private.stock_product_previews SET created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour'`)
    assert.deepEqual(await refusalOf(await confirm(manager, actor, late)), [409, 'preview_unavailable'])
    assert.equal(row('TARDE-1'), null)
    assert.notEqual(everything(), before)
  })

  const discarded = async (response: Response) => {
    assert.equal(response.status, 200, await response.clone().text())
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    return (await response.json()) as ImportDiscarded
  }

  for (const [format, sku] of [['csv', 'FUERA-1'], ['xlsx', 'FUERA-2']] as const) {
    test(`a cancelled review cannot be confirmed, and nothing of it is written, ${format}`, async () => {
      const before = everything()
      const rows = [[sku, 'Reservado', '', 'sí']]
      const preview = await reviewed(format, format === 'csv' ? csv(HEADERS.join(), rows[0].join()) : book(rows))
      const other = await reviewed('csv', csv(HEADERS.join(), 'SIGUE-1,,,sí'))
      assert.deepEqual(await discarded(await discard(manager, actor, preview.preview_id)), { result: 'discarded' })
      assert.deepEqual(await refusalOf(await confirm(manager, actor, preview)), [409, 'preview_unavailable'])
      // The answer was lost, or a second click: the same.
      const again = await Promise.all(Array.from({ length: 4 }, () => discard(manager, actor, preview.preview_id)))
      for (const answer of again) assert.deepEqual(await discarded(answer), { result: 'discarded' })
      assert.deepEqual(await refusalOf(await confirm(manager, actor, preview)), [409, 'preview_unavailable'])
      assert.equal(everything(), before, 'no product, no record, no answered request')
      assert.ok(!sql('SELECT string_agg(p::text, chr(10)) FROM private.stock_product_previews p').includes('Reservado'))
      assert.equal((await imported(await confirm(manager, actor, other))).totals.create, 1, 'another review is still good')
    })
  }

  test('cancelling what was already imported undoes nothing and answers with its receipt', async () => {
    const preview = await reviewed('csv', csv(HEADERS.join(), 'TARDE-2,Hecho,,sí', '123,Cambiado,,sí'))
    const request_id = randomUUID()
    const receipt = await imported(await confirm(manager, actor, preview, { request_id }))
    const before = everything()
    for (let n = 0; n < 2; n++) {
      assert.deepEqual(await discarded(await discard(manager, actor, preview.preview_id)), { result: 'confirmed', receipt })
    }
    assert.deepEqual(await imported(await confirm(manager, actor, preview, { request_id })), receipt, 'and its request keeps its answer')
    assert.equal(everything(), before)
  })

  test('cancelled and confirmed at once: one of the two, and both answers agree with the catalog', async () => {
    for (let n = 0; n < 12; n++) {
      const sku = `CARRERA-${n}`
      const preview = await reviewed('csv', csv(HEADERS.join(), `${sku},,,sí`))
      const request_id = randomUUID()
      // Each goes first half of the times.
      const calls = [() => confirm(manager, actor, preview, { request_id }), () => discard(manager, actor, preview.preview_id)]
      const sent = n % 2 ? calls.map((send) => send()) : calls.toReversed().map((send) => send()).toReversed()
      const [confirmed, cancelled] = await Promise.all(sent)
      const { result } = await discarded(cancelled)
      assert.equal(confirmed.status, result === 'confirmed' ? 200 : 409)
      if (result === 'discarded') assert.deepEqual(await refusalOf(confirmed), [409, 'preview_unavailable'])
      assert.equal(row(sku) !== null, result === 'confirmed')
      assert.equal(audit(request_id), result === 'confirmed' ? sku : '')
    }
  })

  test('who may cancel: the person who reviewed it, still with the permission, from this app', async () => {
    const before = everything()
    const preview = await reviewed('csv', GOOD.csv)
    const { preview_id } = preview
    const boss = await signIn('super_admin')
    assert.deepEqual(await refusalOf(await discard(boss, actorId('super_admin'), preview_id)), [409, 'preview_unavailable'], "another manager's")
    assert.deepEqual(await refusalOf(await discard(manager, actor, randomUUID())), [409, 'preview_unavailable'], 'unknown: the same answer')
    for (const role of ROLES.filter((role) => role !== 'admin' && role !== 'super_admin')) {
      assert.deepEqual(await refusalOf(await discard(await signIn(role), userId(role), preview_id)), [403, 'forbidden'], role)
    }
    for (const other of [actorId('editor'), '', null]) {
      assert.deepEqual(await refusalOf(await discard(manager, other as string, preview_id)), [409, 'session_changed'])
    }
    for (const bad of ['x', 5, null, undefined, [preview_id]]) {
      assert.deepEqual(await refusalOf(await discard(manager, actor, bad)), [400, 'invalid_request'], JSON.stringify(bad))
    }
    const cookie = (await signInCookies('admin')).map(({ name, value }) => `${name}=${encodeURIComponent(value)}`).join('; ')
    const body = JSON.stringify({ actor_id: actor, preview_id })
    assert.deepEqual(await refusalOf(await fetch(`${APP}/api/products/import/discard`, {
      method: 'POST', headers: { cookie, origin: 'https://malicioso.example', 'content-type': 'text/plain' }, body,
    })), [403, 'cross_origin'])
    const anonymous = await fetch(`${APP}/api/products/import/discard`, { redirect: 'manual', ...post({ actor_id: actor, preview_id }) })
    assert.ok([401, 307].includes(anonymous.status))
    assert.equal((await manager('/api/products/import/discard')).status, 405, 'never by following a link')
    overridePermission('admin', 'manage.products', false)
    assert.deepEqual(await refusalOf(await discard(manager, actor, preview_id)), [403, 'forbidden'])
    clearOverrides()
    assert.equal(everything(), before)
    // Refused all those times, it is still there to be confirmed.
    assert.equal((await imported(await confirm(manager, actor, preview))).totals.create, 1)
  })

  test('expired reviews are cleaned up with nobody importing; live ones, receipts and the record stay', async () => {
    const done = await reviewed('csv', csv(HEADERS.join(), 'LIMPIA-1,,,sí'))
    const request_id = randomUUID()
    const receipt = await imported(await confirm(manager, actor, done, { request_id }))
    const late = await reviewed('csv', csv(HEADERS.join(), 'LIMPIA-2,Secreto,,sí'))
    sql(`UPDATE private.stock_product_previews SET created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour'`)
    const live = await reviewed('csv', csv(HEADERS.join(), 'LIMPIA-3,,,sí'))
    const cancelled = await reviewed('csv', csv(HEADERS.join(), 'LIMPIA-4,,,sí'))
    await discarded(await discard(manager, actor, cancelled.preview_id))
    const before = everything()
    assert.equal(sql('SELECT private.stock_purge_product_previews()'), '1', 'the review after it had cleaned the expired one')
    assert.equal(previews(), 1)
    assert.equal(everything(), before)
    for (const gone of [late, cancelled]) {
      assert.deepEqual(await refusalOf(await discard(manager, actor, gone.preview_id)), [409, 'preview_unavailable'])
      assert.deepEqual(await refusalOf(await confirm(manager, actor, gone)), [409, 'preview_unavailable'])
    }
    assert.deepEqual(await imported(await confirm(manager, actor, done, { request_id })), receipt)
    assert.equal((await imported(await confirm(manager, actor, live))).totals.create, 1)
  })

  test('before its migration, cancelling says it could not, and nothing else stops working', async () => {
    const preview = await reviewed('csv', GOOD.csv)
    const reload = async (isThere: boolean) => {
      sql(`NOTIFY pgrst, 'reload schema'`)
      for (let n = 0; n < 100; n++) {
        const { status } = await discard(manager, actor, randomUUID())
        if ((status === 409) === isThere) return
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      assert.fail('the API did not read the schema again')
    }
    sql('ALTER FUNCTION public.discard_stock_product_preview(uuid) RENAME TO stock_test_hidden')
    try {
      await reload(false)
      assert.deepEqual(await refusalOf(await discard(manager, actor, preview.preview_id)), [500, 'failed'])
      assert.equal((await imported(await confirm(manager, actor, preview))).totals.create, 1)
    } finally {
      sql('ALTER FUNCTION public.stock_test_hidden(uuid) RENAME TO discard_stock_product_preview')
      await reload(true)
    }
  })

  test('if a product changed after the review, nothing is imported', async () => {
    const lines = ['VIEJO-1,De archivo,,sí', 'OTRO-1,También,,sí']
    await importCsv('VIEJO-1,Antes,,sí')
    for (const change of [
      `UPDATE public.stock_products SET name = 'De otra persona', updated_at = now() WHERE sku = 'VIEJO-1'`,
      `INSERT INTO public.stock_products (sku, name) VALUES ('otro-1', 'Llegó antes')`,
    ]) {
      const preview = await reviewed('csv', csv(HEADERS.join(), ...lines))
      sql(change)
      const before = everything()
      assert.deepEqual(await refusalOf(await confirm(manager, actor, preview)), [409, 'preview_stale'])
      assert.equal(everything(), before)
    }
    const again = await reviewed('csv', csv(HEADERS.join(), ...lines))
    assert.deepEqual(counts(again.totals), [2, 0, 2, 0, 0], 'reviewed again, it says what it would replace')
    assert.equal(again.rows[0].before?.name, 'De otra persona')
    await imported(await confirm(manager, actor, again))
    assert.equal(row('otro-1').name, 'También')
  })

  test('confirmed twice at once, or again after a lost answer: done once, answered the same', async () => {
    const preview = await reviewed('csv', csv(HEADERS.join(), 'UNA-1,Uno,,sí', 'UNA-2,Dos,,sí'))
    const request_id = randomUUID()
    const answers = await Promise.all(Array.from({ length: 5 }, () => confirm(manager, actor, preview, { request_id })))
    const receipts = await Promise.all(answers.map(imported))
    for (const receipt of receipts) assert.deepEqual(receipt, receipts[0])
    assert.equal(audit(request_id), 'UNA-1,UNA-2')

    // The answer was lost, somebody edits, and the first request arrives again.
    sql(`UPDATE public.stock_products SET name = 'Después' WHERE sku = 'UNA-1'`)
    assert.deepEqual(await imported(await confirm(manager, actor, preview, { request_id })), receipts[0])
    assert.equal(row('UNA-1').name, 'Después')
    assert.deepEqual(await refusalOf(await confirm(manager, actor, preview)), [409, 'preview_unavailable'], 'a new request does not repeat it')

    const next = await reviewed('csv', csv(HEADERS.join(), 'UNA-3,,,sí'))
    assert.deepEqual(await refusalOf(await confirm(manager, actor, next, { request_id })), [409, 'request_reused'])
    const rivals = await Promise.all([confirm(manager, actor, next), confirm(manager, actor, next)])
    assert.deepEqual(rivals.map(({ status }) => status).sort(), [200, 409])
    assert.equal(sql(`SELECT count(*) FROM private.stock_product_changes WHERE sku = 'UNA-3'`), '1')
  })

  test('two files over the same products at once: one is applied, the other must be reviewed again', async () => {
    const boss = await signIn('super_admin')
    const one = await reviewed('csv', csv(HEADERS.join(), 'CRUCE-1,Uno,,sí', 'CRUCE-2,Uno,,sí'))
    const two = (await (await upload(boss, actorId('super_admin'), 'csv', csv(HEADERS.join(), 'CRUCE-2,Dos,,sí', 'CRUCE-1,Dos,,sí'))).json()) as ImportPreview
    const results = await Promise.all([confirm(manager, actor, one), confirm(boss, actorId('super_admin'), two)])
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409])
    assert.deepEqual(await refusalOf(results.find(({ status }) => status === 409)!), [409, 'preview_stale'])
    assert.equal(row('CRUCE-1').name, row('CRUCE-2').name, 'never a mix')
  })

  test('a failure in the middle undoes all of it, and the same request can finish later', async () => {
    const preview = await reviewed('csv', csv(HEADERS.join(), 'ROLL-1,,,sí', 'ROLL-2,,,sí', 'ROLL-3,,,sí', '123,Cambiado,,sí'))
    const before = everything()
    const request_id = randomUUID()
    sql(`CREATE FUNCTION public.stock_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN IF NEW.sku = 'ROLL-3' THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$;
         CREATE TRIGGER stock_test_fail BEFORE INSERT ON public.stock_products FOR EACH ROW EXECUTE FUNCTION public.stock_test_fail()`)
    try {
      assert.deepEqual(await refusalOf(await confirm(manager, actor, preview, { request_id })), [500, 'failed'])
      assert.deepEqual([everything(), previews()], [before, 1])
    } finally {
      sql('DROP TRIGGER stock_test_fail ON public.stock_products; DROP FUNCTION public.stock_test_fail()')
    }
    assert.equal((await imported(await confirm(manager, actor, preview, { request_id }))).totals.create, 3)
    assert.equal(row('123').name, 'Cambiado')
  })

  test('nothing of a file stays but its preview, and that one is for nobody to read', async () => {
    const bytes = csv(HEADERS.join(), 'SECRETO-1,Nombre reservado,,sí')
    const hash = createHash('sha256').update(bytes).digest('hex')
    await reviewed('csv', bytes)
    assert.equal(previews(), 1)
    for (const role of ['admin', 'super_admin'] as const) {
      assert.throws(() => asRole(role, 'SELECT * FROM private.stock_product_previews'), /permission denied/)
    }
    // The first one leaves when there are more than five of a person, or when it expires and there is another.
    for (let n = 0; n < 5; n++) await reviewed('csv', csv(HEADERS.join(), `OTRO-${n},,,sí`))
    const kept = sql('SELECT string_agg(p::text, chr(10)) FROM private.stock_product_previews p')
    assert.equal(previews(), 5)
    assert.ok(!kept.includes('SECRETO-1') && !kept.includes(hash))
    sql(`UPDATE private.stock_product_previews SET created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour'`)
    await reviewed('csv', GOOD.csv)
    assert.equal(previews(), 1)
  })
}

// Importar productos, with real files chosen in a real browser. Only an
// installation with its own products (customer B) has it.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import {
  actorId, asRole, clearOverrides, isStandalone, keepProducts, overridePermission, resetRacks, sql,
} from '../api/fixtures.ts'
import { labelOf } from '../api/session.ts'
import { HEADERS, book, csv } from '../import/cases.ts'
import { chooseRack, signInAs } from './helpers.ts'
import { launchWithCamera } from './qr-video.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const input = (page: Page) => page.getByLabel('Archivo de Excel (.xlsx) o CSV')
const reviewed = (page: Page) => page.getByRole('list', { name: 'Revisión del archivo' }).getByRole('listitem').filter({ hasText: /^Fila/ })
const receipt = (page: Page) => page.getByRole('region', { name: 'Importación terminada' })
const alert = (page: Page) => page.getByRole('main').getByRole('alert')

const FILES = {
  csv: (rows: string[][]) => ({
    name: 'productos.csv', mimeType: 'text/csv',
    buffer: csv(HEADERS.join(), ...rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join())),
  }),
  xlsx: (rows: string[][]) => ({
    name: 'productos.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: book(rows),
  }),
}
type Chosen = Parameters<ReturnType<typeof input>['setInputFiles']>[0]

const stored = (sku: string) =>
  sql(`SELECT concat_ws('|', sku, name, coalesce(barcode, '-'), active) FROM public.stock_products WHERE upper(sku) = upper('${sku}')`)
/** The catalog and its record: what must stay the same when nothing is imported. */
const catalog = () => sql(`SELECT md5(concat(
  (SELECT string_agg(to_jsonb(p)::text, ',' ORDER BY id) FROM public.stock_products p),
  (SELECT string_agg(to_jsonb(c)::text, ',' ORDER BY id) FROM private.stock_product_changes c)))`)
const imports = () => sql(`SELECT count(DISTINCT request_id) FROM private.stock_product_changes WHERE operation = 'import'`)

type Kept = { preview_id: string; digest: string }
/** Confirms a kept review as the page itself would, through the app's endpoint. */
const confirmKept = (page: Page, { preview_id, digest }: Kept) =>
  page.evaluate(async (body) => {
    const response = await fetch('/api/products/import/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, request_id: crypto.randomUUID() }),
    })
    return [response.status, (await response.json()).code]
  }, { actor_id: actorId('admin'), preview_id, digest })

async function open(page: Page, context: BrowserContext) {
  await signInAs(context, 'admin')
  await page.goto('/productos/importar')
}
async function review(page: Page, file: Chosen) {
  await input(page).setInputFiles(file)
  await button(page, 'Revisar archivo').click()
}
/** Cancels the review on the screen: while a file is being read, "Cancelar" is another button. */
async function cancelReview(page: Page) {
  await expect(button(page, 'Importar…')).toBeVisible()
  await button(page, 'Cancelar').click()
}

if (!isStandalone()) {
  test('no import here: not by its address, not for administrators', async ({ page, context }) => {
    for (const role of ['super_admin', 'admin', 'editor'] as const) {
      await signInAs(context, role)
      await page.goto('/productos/importar')
      await expect(page.getByText('Los productos no se administran en esta instalación.')).toBeVisible()
      await expect(page.locator('input[type=file]')).toHaveCount(0)
      await expect(page.getByRole('link', { name: /plantilla|Importar/ })).toHaveCount(0)
    }
  })
} else {
  const restore = keepProducts()
  const reset = () => {
    clearOverrides()
    resetRacks()
    restore()
  }
  test.beforeEach(reset)
  test.afterAll(reset)

  for (const [format, width] of [['csv', 390], ['xlsx', 1280]] as const) {
    test(`from the file to the receipt with the keyboard, ${format}, ${width} px wide`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 800 })
      sql(`INSERT INTO public.stock_products (sku, name, barcode, active) VALUES
        ('CAMBIA-1', 'Antes', '0100', true), ('APAGA-1', 'Se apaga', NULL, true), ('PRENDE-1', '', NULL, false), ('IGUAL-1', 'Igual', NULL, true)`)
      await signInAs(context, 'admin')
      await page.goto('/productos')
      await page.getByRole('link', { name: 'Importar productos' }).focus()
      await page.keyboard.press('Enter')
      await page.waitForURL('/productos/importar')
      const before = catalog()
      await input(page).setInputFiles(FILES[format]([
        ['000777', 'Ñandú, "azul"', '0750', 'sí'], ['777', '', '', 'no'], ['cambia-1', 'Después', '', 'sí'],
        ['APAGA-1', 'Se apaga', '', 'no'], ['PRENDE-1', '', '', 'sí'], ['IGUAL-1', 'Igual', '', 'sí'],
      ]))
      await expect(page.getByText(`productos.${format}`)).toBeVisible()
      await input(page).focus()
      await page.keyboard.press('Tab')
      await expect(button(page, 'Revisar archivo')).toBeFocused()
      await page.keyboard.press('Enter')

      await expect(page.getByRole('heading', { name: `3. Revisa productos.${format}` })).toBeFocused()
      for (const count of ['0Con error', '2Nuevos', '3Cambian', '1Sin cambios', '6Todas las filas']) {
        await expect(page.getByRole('group', { name: 'Filas del archivo' }).getByRole('button').filter({ hasText: count })).toHaveText(count)
      }
      await expect(page.getByText('Todavía no se importó nada.')).toBeVisible()
      await expect(reviewed(page)).toHaveCount(6)
      const changed = reviewed(page).nth(2)
      await expect(changed).toContainText('Fila 4')
      await expect(changed).toContainText('CAMBIA-1')
      await expect(changed).toContainText(/Nombre: Antes →\s+cambia a Después/)
      await expect(changed).toContainText('Se borra el código de barras: 0100')
      await expect(reviewed(page).nth(3)).toContainText('Se desactiva: estaba activo.')
      await expect(reviewed(page).nth(4)).toContainText('Se reactiva: estaba inactivo.')
      expect(catalog(), 'reviewing changes nothing').toBe(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing wider than the screen').toBe(true)

      await page.keyboard.press('Tab')
      await expect(button(page, 'Importar…')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toContainText('2 productos nuevos y 3 que cambian.')
      await expect(dialog(page)).toContainText('1 se desactiva')
      await expect(dialog(page)).toContainText('1 pierde su código de barras')
      await page.keyboard.press('Escape')
      await expect(dialog(page)).toHaveCount(0)
      await expect(button(page, 'Importar…')).toBeFocused()
      await page.keyboard.press('Enter')
      await button(page, 'Sí, importar').focus()
      await page.keyboard.press('Enter')

      await expect(page.getByRole('heading', { name: 'Importación terminada' })).toBeFocused()
      const reference = sql(`SELECT DISTINCT request_id FROM private.stock_product_changes WHERE operation = 'import'`)
      await expect(receipt(page)).toContainText(`Folio: ${reference}`)
      await expect(receipt(page)).toContainText('2 productos nuevos y 3 que cambian.')
      expect(['000777', '777', 'CAMBIA-1', 'APAGA-1', 'PRENDE-1'].map(stored)).toEqual([
        '000777|Ñandú, "azul"|0750|t', '777||-|f', 'CAMBIA-1|Después|-|t', 'APAGA-1|Se apaga|-|f', 'PRENDE-1||-|t',
      ])
      await page.getByRole('link', { name: 'Ver los productos' }).click()
      await expect(page.getByRole('region', { name: 'Lista de productos' })).toContainText('Ñandú, "azul"')
    })
  }

  test('errors say the row and how to fix it; the corrected file is imported', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    await review(page, {
      ...FILES.xlsx([]),
      buffer: book([
        ['BIEN-1', 'Uno', '', 'sí'],
        [{ xml: '<c r="A3"><v>123</v></c>' }, '', '', 'sí'],
        ['=1+1', '', '', 'quizá'],
        ['bien-1', '', '7501234567890', ''],
      ]),
    })
    await expect(alert(page).first()).toContainText('4 filas tienen errores. No se puede importar nada')
    await expect(button(page, 'Importar…')).toHaveCount(0)
    await expect(reviewed(page), 'the ones with errors').toHaveCount(4)
    await expect(reviewed(page).nth(0)).toContainText('la primera es la 2')
    await expect(reviewed(page).nth(1)).toContainText('No se pudo leer')
    await expect(reviewed(page).nth(1)).toContainText('Código (celda A3): Es un número o una fecha, no texto')
    await expect(reviewed(page).nth(2)).toContainText('Activo (celda D4): Escribe sí o no.')
    await expect(reviewed(page).nth(3)).toContainText('la primera es la 2')
    await expect(reviewed(page).nth(3)).toContainText('Ese código de barras ya es del producto 000123.')
    await expect(reviewed(page).nth(3)).toContainText('No puede quedar vacío: escribe sí o no.')

    const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Descargar los errores').click()])
    expect(download.suggestedFilename()).toBe('errores-de-importacion.csv')
    const errors = readFileSync(await download.path(), 'utf8')
    expect(errors.startsWith('\uFEFFFila,Celda,Código,Dato,Qué corregir\r\n2,,BIEN-1,Código,')).toBe(true)
    expect(errors).toContain('\r\n3,A3,')
    expect(errors).toContain('\r\n4,D4,')
    expect(errors, 'nothing that a spreadsheet would run').not.toMatch(/(^|,|\n)"?[=+@-]/m)
    expect(catalog()).toBe(before)

    await button(page, 'Elegir el archivo corregido').click()
    await review(page, FILES.xlsx([['BIEN-1', 'Uno', '', 'sí'], ['000123B', '', '', 'no']]))
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(receipt(page)).toBeVisible()
    expect([stored('BIEN-1'), stored('000123B')]).toEqual(['BIEN-1|Uno|-|t', '000123B||-|f'])
  })

  test('a long file is reviewed in parts, and by kind of change', async ({ page, context }) => {
    await open(page, context)
    await review(page, FILES.csv([
      ...Array.from({ length: 149 }, (_, n) => [`LARGO-${n}`, '', '', 'sí']), ['000123', 'Otro nombre', '', 'sí'],
    ]))
    await expect(reviewed(page)).toHaveCount(100)
    await button(page, 'Mostrar más filas (50)').click()
    await expect(reviewed(page)).toHaveCount(150)
    await page.getByRole('button', { name: /Cambian/ }).click()
    await expect(reviewed(page)).toHaveCount(1)
    await expect(reviewed(page)).toContainText('Fila 151')
    await page.getByRole('button', { name: /Con error/ }).click()
    await expect(page.getByText('Ninguna fila.')).toBeVisible()
  })

  test('a file that cannot be read says why, and the next one works', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    await button(page, 'Revisar archivo').click()
    await expect(alert(page)).toHaveText('Primero elige un archivo.')
    let sent = 0
    page.on('request', (request) => { if (request.url().includes('/import/preview')) sent++ })
    for (const [file, message, isSent] of [
      [{ name: 'foto.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') }, /Elige un archivo de Excel/, false],
      [{ name: 'grande.csv', mimeType: 'text/csv', buffer: Buffer.alloc(2_000_001, 32) }, /pesa más de 2 MB/, false],
      [{ ...FILES.csv([]), buffer: book([['A', '', '', 'no']]) }, /no corresponde a su extensión/, true],
      [{ ...FILES.csv([]), buffer: Buffer.from('sku;name;barcode;active\nA;B;;no') }, /no están separadas con comas/, true],
      [{ ...FILES.xlsx([]), buffer: book([[{ xml: '<c r="A2" t="str"><f>"A"</f><v>A</v></c>' }, '', '', 'no']]) }, /La celda A2 tiene una fórmula/, true],
    ] as const) {
      const already = sent
      await review(page, file)
      await expect(alert(page)).toHaveText(message)
      expect(sent - already).toBe(isSent ? 1 : 0)
    }
    expect(catalog()).toBe(before)
    await review(page, FILES.csv([['YA-1', '<img src=x onerror=alert(1)>', '', 'sí']]))
    await expect(reviewed(page)).toContainText('<img src=x onerror=alert(1)>')
    await expect(page.locator('img[src=x]')).toHaveCount(0)
  })

  test('cancelling leaves everything as it was, at every step', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    let release = () => {}
    await page.route('**/import/preview?**', async (route) => {
      await new Promise<void>((resolve) => { release = resolve })
      await route.continue().catch(() => {})
    }, { times: 1 })
    await review(page, FILES.csv([['CANCELA-1', '', '', 'sí']]))
    await button(page, 'Cancelar').click()
    release()
    await expect(button(page, 'Revisar archivo')).toBeVisible()
    await expect(alert(page)).toHaveCount(0)
    await expect(page.getByText('productos.csv'), 'the file is still chosen').toBeVisible()

    await button(page, 'Revisar archivo').click()
    await button(page, 'Importar…').click()
    await dialog(page).getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(reviewed(page), 'back to the review, still good').toHaveCount(1)
    await expect(button(page, 'Importar…')).toBeFocused()
    await button(page, 'Cancelar').click()
    await expect(page.getByRole('status').filter({ hasText: 'Se canceló la revisión. No se importó nada.' })).toBeFocused()
    await expect(page.getByText('productos.csv')).toHaveCount(0)
    await expect(reviewed(page)).toHaveCount(0)
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0)
    expect(catalog()).toBe(before)
  })

  test('a cancelled review cannot be confirmed afterwards, not even by who kept its answer', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    const answered = page.waitForResponse('**/import/preview?**')
    await review(page, FILES.csv([['CANCELADA-1', '', '', 'sí']]))
    // Kept in the memory of the test only.
    const kept = (await (await answered).json()) as Kept
    await cancelReview(page)
    await expect(input(page)).toBeVisible()
    expect(await confirmKept(page, kept)).toEqual([409, 'preview_unavailable'])
    expect([stored('CANCELADA-1'), imports()]).toEqual(['', '0'])
    expect(catalog(), 'no product and no record of a change').toBe(before)
  })

  test('an import that was refused is not offered again when the permission comes back', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    const file = FILES.csv([['NEGADA-1', 'Reservado', '', 'sí']])
    await review(page, file)
    await button(page, 'Importar…').click()
    overridePermission('admin', 'manage.products', false)
    const answered = page.waitForResponse('**/import/confirm')
    await button(page, 'Sí, importar').click()
    const refused = await answered
    expect([refused.status(), (await refused.json()).code]).toEqual([403, 'forbidden'])
    await expect(alert(page)).toContainText('Tu cuenta no puede administrar los productos.')
    expect(catalog()).toBe(before)

    // The same tab, with whatever it remembers.
    clearOverrides()
    const sent: string[] = []
    page.on('request', (request) => { if (request.method() === 'POST') sent.push(new URL(request.url()).pathname) })
    await page.goto('/productos/importar')
    expect(await page.evaluate(() => sessionStorage.length), 'this tab remembers no request').toBe(0)
    await expect(input(page)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Una importación quedó sin respuesta' })).toHaveCount(0)
    for (const name of ['Comprobar', 'Olvidarla']) await expect(button(page, name)).toHaveCount(0)
    expect([sent, catalog()], 'nothing is sent by returning').toEqual([[], before])

    // Reviewed and confirmed again, by the person: then it is imported.
    await review(page, file)
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(receipt(page)).toContainText('1 producto nuevo.')
    expect([stored('NEGADA-1'), imports()]).toEqual(['NEGADA-1|Reservado|-|t', '1'])
  })

  test('a review closed and opened again is still imported; a double click cancels once', async ({ page, context }) => {
    await open(page, context)
    const sent: string[] = []
    page.on('request', (request) => { if (/import\/(confirm|discard)$/.test(request.url())) sent.push(new URL(request.url()).pathname.split('/').pop()!) })
    await review(page, FILES.xlsx([['VUELVE-1', '', '', 'sí']]))
    await button(page, 'Importar…').click()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    expect(sent, 'closing the question tells the server nothing').toEqual([])
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(receipt(page)).toBeVisible()
    expect([sent, stored('VUELVE-1')]).toEqual([['confirm'], 'VUELVE-1||-|t'])

    await button(page, 'Importar otro archivo').click()
    const before = catalog()
    let release = () => {}
    await page.route('**/import/discard', async (route) => {
      await new Promise<void>((resolve) => { release = resolve })
      await route.continue()
    }, { times: 1 })
    await review(page, FILES.csv([['DOBLE-2', '', '', 'sí']]))
    await expect(button(page, 'Importar…')).toBeVisible()
    await button(page, 'Cancelar').dblclick()
    await expect(button(page, 'Cancelando…')).toBeVisible()
    await expect(page.getByText('Se canceló la revisión.'), 'not before the server says so').toHaveCount(0)
    // Says it is not available; a tap on it does nothing.
    await button(page, 'Importar…').click({ force: true })
    await expect(dialog(page), 'nor imported meanwhile').toHaveCount(0)
    release()
    await expect(page.getByText('Se canceló la revisión. No se importó nada.')).toBeVisible()
    expect(sent).toEqual(['confirm', 'discard'])
    expect(catalog()).toBe(before)
  })

  test('when the answer to a cancellation is lost, it says so and can be asked again', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    for (const [sku, lose] of [
      ['CORTE-1', async (route: Route) => { await route.fetch(); await route.abort() }],
      ['CORTE-2', (route: Route) => route.abort()],
      ['CORTE-3', (route: Route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html>' })],
    ] as const) {
      const answered = page.waitForResponse('**/import/preview?**')
      await page.route('**/import/discard', lose, { times: 1 })
      await review(page, FILES.csv([[sku, '', '', 'sí']]))
      const kept = (await (await answered).json()) as Kept
      await cancelReview(page)
      await expect(alert(page)).toContainText('No sabemos si la revisión se canceló. Toca «Cancelar otra vez».')
      await expect(alert(page)).toContainText(/vence sola a las \d+:\d\d/)
      await expect(page.getByText('Se canceló la revisión.')).toHaveCount(0)
      await expect(button(page, 'Importar…')).toHaveCount(0)
      await button(page, 'Cancelar otra vez').click()
      await expect(page.getByText('Se canceló la revisión. No se importó nada.')).toBeVisible()
      expect(await confirmKept(page, kept)).toEqual([409, 'preview_unavailable'])
    }

    // Without a connection for good, the person can leave, and is told the truth.
    await page.route('**/import/discard', (route) => route.abort())
    await review(page, FILES.csv([['CORTE-4', '', '', 'sí']]))
    await cancelReview(page)
    await button(page, 'Salir sin cancelar').click()
    await expect(page.getByText(/^No sabemos si la revisión se canceló\. Vence sola a las /)).toBeVisible()
    await expect(input(page)).toBeAttached()
    expect(catalog()).toBe(before)
  })

  test('cancelling a review that was imported, or that is gone, says what happened', async ({ page, context }) => {
    await open(page, context)
    const answered = page.waitForResponse('**/import/preview?**')
    await review(page, FILES.csv([['YA-HECHO', '', '', 'sí']]))
    // The same person confirmed it from elsewhere.
    expect(await confirmKept(page, (await (await answered).json()) as Kept)).toEqual([200, undefined])
    const before = catalog()
    await cancelReview(page)
    await expect(page.getByText('Ya no se podía cancelar: esta importación ya se había hecho.')).toBeVisible()
    await expect(page.getByText('Se canceló la revisión.')).toHaveCount(0)
    await expect(receipt(page)).toContainText('1 producto nuevo.')
    const reference = sql(`SELECT request_id FROM private.stock_product_changes WHERE sku = 'YA-HECHO'`)
    await expect(receipt(page)).toContainText(`Folio: ${reference}`)

    await button(page, 'Importar otro archivo').click()
    await review(page, FILES.csv([['VENCIDO-1', '', '', 'sí']]))
    await expect(reviewed(page)).toHaveCount(1)
    sql(`UPDATE private.stock_product_previews SET created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour';
         SELECT private.stock_purge_product_previews()`)
    await button(page, 'Cancelar').click()
    await expect(page.getByText('Esa revisión ya había vencido o ya no existía. No se importó nada con ella.')).toBeVisible()
    expect(catalog()).toBe(before)
  })

  test('cancelling without the permission, or in another session, does not claim it was done', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    await review(page, FILES.csv([['SINPERMISO-1', 'Secreto', '', 'sí']]))
    await expect(reviewed(page)).toHaveCount(1)
    overridePermission('admin', 'manage.products', false)
    await button(page, 'Cancelar').click()
    await expect(alert(page)).toContainText('Tu cuenta no puede administrar los productos.')
    await expect(page.getByText('Se canceló')).toHaveCount(0)
    expect(await page.content()).not.toContain('Secreto')

    clearOverrides()
    await page.reload()
    await review(page, FILES.csv([['OTRASESION-1', 'Secreto', '', 'sí']]))
    await expect(reviewed(page)).toHaveCount(1)
    await signInAs(context, 'super_admin')
    await button(page, 'Cancelar').click()
    await expect(alert(page)).toContainText('Cambió la sesión.')
    await expect(page.getByText('Se canceló')).toHaveCount(0)
    expect(catalog()).toBe(before)
  })

  test('a double click imports once; the same file again has nothing to import', async ({ page, context }) => {
    await open(page, context)
    let sent = 0
    await page.route('**/import/confirm', async (route) => { sent++; await route.continue() })
    await review(page, FILES.xlsx([['DOBLE-1', 'Uno', '', 'sí']]))
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').dblclick()
    await expect(receipt(page)).toBeVisible()
    expect([sent, imports()]).toEqual([1, '1'])
    const before = catalog()
    await button(page, 'Importar otro archivo').click()
    await review(page, FILES.csv([['DOBLE-1', 'Uno', '', 'sí']]))
    await expect(page.getByText('El catálogo ya tiene estos mismos datos: no hay nada que importar.')).toBeVisible()
    await expect(button(page, 'Importar…')).toHaveCount(0)
    expect(catalog()).toBe(before)
  })

  test('when the answer is lost, the result is recovered and nothing is done twice', async ({ page, context }) => {
    await open(page, context)
    const lose = async (route: Route) => { await route.fetch(); await route.abort() }
    await page.route('**/import/confirm', lose, { times: 1 })
    await review(page, FILES.csv([['PERDIDO-1', '', '', 'sí']]))
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(dialog(page).getByRole('alert')).toContainText('No sabemos si se importó.')
    expect(imports()).toBe('1')
    await button(page, 'Reintentar').click()
    await expect(receipt(page)).toContainText('1 producto nuevo.')
    expect(imports()).toBe('1')

    // Lost, and the page reloaded: asked again from what this tab remembers.
    await button(page, 'Importar otro archivo').click()
    await page.route('**/import/confirm', lose, { times: 1 })
    await review(page, FILES.csv([['PERDIDO-2', 'Reservado', '', 'sí']]))
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    expect(await page.evaluate(() => JSON.stringify(sessionStorage)), 'nothing of the file').not.toMatch(/PERDIDO|Reservado|productos/)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Una importación quedó sin respuesta' })).toBeVisible()
    await expect(input(page)).toHaveCount(0)
    await button(page, 'Comprobar').click()
    await expect(receipt(page)).toContainText('1 producto nuevo.')
    expect(imports()).toBe('2')
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0)

    // It never arrived: asking does it, once.
    await button(page, 'Importar otro archivo').click()
    await page.route('**/import/confirm', (route) => route.abort(), { times: 1 })
    await review(page, FILES.csv([['PERDIDO-3', '', '', 'sí']]))
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    expect(stored('PERDIDO-3')).toBe('')
    await dialog(page).getByRole('button', { name: 'Cerrar' }).click()
    await button(page, 'Comprobar').click()
    await expect(receipt(page)).toBeVisible()
    expect([stored('PERDIDO-3'), imports()]).toEqual(['PERDIDO-3||-|t', '3'])
  })

  // Sent once without an answer, and then refused: nobody knows if it was done, and it must not be done now.
  for (const [arrived, sku] of [[true, 'DUDA-1'], [false, 'DUDA-2']] as const) {
    test(`refused after a lost answer that ${arrived ? 'had imported' : 'never arrived'}: recovered without importing`, async ({ page, context }) => {
      await open(page, context)
      await page.route('**/import/confirm', async (route) => {
        if (arrived) await route.fetch()
        await route.abort()
      }, { times: 1 })
      const file = FILES.csv([[sku, '', '', 'sí']])
      const answered = page.waitForResponse('**/import/preview?**')
      await review(page, file)
      const kept = (await (await answered).json()) as Kept
      await button(page, 'Importar…').click()
      await button(page, 'Sí, importar').click()
      await expect(dialog(page).getByRole('alert')).toContainText('No sabemos si se importó.')
      const before = catalog()
      expect(stored(sku)).toBe(arrived ? `${sku}||-|t` : '')

      overridePermission('admin', 'manage.products', false)
      const refused = page.waitForResponse('**/import/confirm')
      await button(page, 'Reintentar').click()
      expect((await refused).status()).toBe(403)
      await expect(alert(page)).toContainText('Tu cuenta no puede administrar los productos.')

      clearOverrides()
      const sent: string[] = []
      page.on('request', (request) => { if (request.method() === 'POST') sent.push(new URL(request.url()).pathname.split('/').pop()!) })
      await page.goto('/productos/importar')
      await expect(page.getByRole('heading', { name: 'Una importación quedó sin respuesta' })).toBeVisible()
      await expect(page.getByText('Si no se hizo, se cancela: no se importa nada')).toBeVisible()
      await expect(button(page, 'Cancelar la importación')).toHaveCount(0)
      expect(sent).toEqual([])
      // Asking can be lost too: it stays, and is asked again.
      await page.route('**/import/discard', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
      await button(page, 'Comprobar').click()
      await expect(alert(page)).toContainText('Sigue sin respuesta')
      await button(page, 'Comprobar').click()
      if (arrived) {
        await expect(receipt(page)).toContainText('1 producto nuevo.')
        await expect(receipt(page)).toContainText(`Folio: ${sql(`SELECT request_id FROM private.stock_product_changes WHERE sku = '${sku}'`)}`)
      } else {
        await expect(page.getByText('Esa importación no se hizo, y ya no se hará.')).toBeVisible()
        await expect(input(page)).toBeAttached()
      }
      expect(sent, 'nothing was confirmed after the refusal').toEqual(['discard', 'discard'])
      expect(catalog()).toBe(before)
      expect(await page.evaluate(() => sessionStorage.length)).toBe(0)
      expect(await confirmKept(page, kept)).toEqual([409, 'preview_unavailable'])

      if (!arrived) {
        await review(page, file)
        await button(page, 'Importar…').click()
        await button(page, 'Sí, importar').click()
        await expect(receipt(page)).toBeVisible()
      }
      expect([stored(sku), imports()]).toEqual([`${sku}||-|t`, '1'])
    })
  }

  test('a refusal seen by the page, and not by the import, also stops it from being sent again', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    const heading = page.getByRole('heading', { name: 'Una importación quedó sin respuesta' })
    for (const [sku, seen] of [
      // The address opened again while the permission is gone.
      ['PAGINA-1', async () => {
        await page.goto('/productos/importar')
        await expect(page.getByText('Tu cuenta no puede administrar los productos.')).toBeVisible()
      }],
      // The tab that asks, when the person comes back to it.
      ['PAGINA-2', async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(alert(page)).toContainText('Tu cuenta no puede administrar los productos.')
      }],
    ] as const) {
      await page.route('**/import/confirm', (route) => route.abort(), { times: 1 })
      await review(page, FILES.csv([[sku, '', '', 'sí']]))
      await button(page, 'Importar…').click()
      await button(page, 'Sí, importar').click()
      await dialog(page).getByRole('button', { name: 'Cerrar' }).click()
      await expect(heading).toBeVisible()
      overridePermission('admin', 'manage.products', false)
      await seen()
      clearOverrides()
      await page.goto('/productos/importar')
      await expect(heading).toBeVisible()
      await button(page, 'Comprobar').click()
      await expect(page.getByText('Esa importación no se hizo, y ya no se hará.')).toBeVisible()
      expect(catalog()).toBe(before)
    }
  })

  test('an import without an answer can be cancelled, also after a reload, and says so if it was done', async ({ page, context }) => {
    await open(page, context)
    for (const [sku, arrived] of [['RETIRA-1', false], ['RETIRA-2', true]] as const) {
      const answered = page.waitForResponse('**/import/preview?**')
      await page.route('**/import/confirm', async (route) => {
        if (arrived) await route.fetch()
        await route.abort()
      }, { times: 1 })
      await review(page, FILES.csv([[sku, '', '', 'sí']]))
      const kept = (await (await answered).json()) as Kept
      await button(page, 'Importar…').click()
      await button(page, 'Sí, importar').click()
      await expect(dialog(page).getByRole('alert')).toBeVisible()
      await page.reload()
      await button(page, 'Cancelar la importación').click()
      if (arrived) {
        await expect(page.getByText('Ya no se podía cancelar: esta importación ya se había hecho.')).toBeVisible()
        await expect(receipt(page)).toContainText('1 producto nuevo.')
      } else {
        await expect(page.getByText('Esa importación no se hizo, y ya no se hará.')).toBeVisible()
      }
      expect(await confirmKept(page, kept)).toEqual([409, 'preview_unavailable'])
      expect([stored(sku), await page.evaluate(() => sessionStorage.length)]).toEqual([arrived ? `${sku}||-|t` : '', 0])
      await expect(button(page, 'Comprobar')).toHaveCount(0)
    }
    expect(imports()).toBe('1')
  })

  test('another account in the same tab is never offered it, and it is gone for the first one', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    await page.route('**/import/confirm', (route) => route.abort(), { times: 1 })
    await review(page, FILES.csv([['CUENTA-1', '', '', 'sí']]))
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    for (const role of ['super_admin', 'admin'] as const) {
      await signInAs(context, role)
      await page.goto('/productos/importar')
      await expect(input(page)).toBeAttached()
      await expect.poll(() => page.evaluate(() => sessionStorage.length)).toBe(0)
      for (const name of ['Comprobar', 'Cancelar la importación']) await expect(button(page, name)).toHaveCount(0)
    }
    expect(catalog()).toBe(before)
  })

  test('what changed or expired after the review is reviewed again', async ({ page, context }) => {
    sql(`INSERT INTO public.stock_products (sku, name) VALUES ('VIEJO-1', 'Antes')`)
    await open(page, context)
    await review(page, FILES.csv([['VIEJO-1', 'Del archivo', '', 'sí']]))
    await expect(reviewed(page)).toContainText('Antes')
    asRole('super_admin', `SELECT public.update_stock_product(gen_random_uuid(), (i ->> 'id')::uuid, i ->> 'version', 'De otra persona', NULL, true)
                           FROM jsonb_array_elements(public.list_stock_products('VIEJO-1', 'all', NULL, 1) -> 'items') i`)
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(dialog(page).getByRole('alert')).toContainText('Alguien cambió productos de este archivo')
    expect(stored('VIEJO-1')).toBe('VIEJO-1|De otra persona|-|t')
    await button(page, 'Revisar otra vez').click()
    await expect(reviewed(page)).toContainText(/Nombre: De otra persona →\s+cambia a Del archivo/)

    sql(`UPDATE private.stock_product_previews SET created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour'`)
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(dialog(page).getByRole('alert')).toContainText('La revisión de este archivo venció')
    expect(stored('VIEJO-1')).toBe('VIEJO-1|De otra persona|-|t')
    await button(page, 'Revisar otra vez').click()
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(receipt(page)).toBeVisible()
    expect(stored('VIEJO-1')).toBe('VIEJO-1|Del archivo|-|t')
  })

  test('a file saved again after it was chosen is chosen again', async ({ page, context }, info) => {
    const path = info.outputPath('cambia.csv')
    writeFileSync(path, csv(HEADERS.join(), 'DISCO-1,,,sí'))
    await open(page, context)
    await input(page).setInputFiles(path)
    writeFileSync(path, csv(HEADERS.join(), 'DISCO-2,Otro contenido,,sí'))
    await button(page, 'Revisar archivo').click()
    await expect(alert(page)).toHaveText('El archivo cambió desde que lo elegiste. Elígelo otra vez.')
    await review(page, path)
    await expect(reviewed(page)).toContainText('DISCO-2')
  })

  test('losing the permission or the session takes the review away and imports nothing', async ({ page, context }) => {
    await open(page, context)
    const before = catalog()
    const file = FILES.csv([['AJENO-1', 'Secreto', '', 'sí']])
    await review(page, file)
    await button(page, 'Importar…').click()
    overridePermission('admin', 'manage.products', false)
    await button(page, 'Sí, importar').click()
    await expect(alert(page)).toContainText('Tu cuenta no puede administrar los productos.')
    expect(await page.content()).not.toContain('Secreto')

    clearOverrides()
    await page.reload()
    await review(page, file)
    await expect(reviewed(page)).toContainText('Secreto')
    // Another manager signs in, in another tab.
    await signInAs(context, 'super_admin')
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(alert(page)).toContainText('Cambió la sesión.')
    await expect(dialog(page)).toHaveCount(0)
    expect(await page.content()).not.toContain('Secreto')
    await button(page, 'Recargar la página').click()
    await expect(input(page), 'nothing of the other person is offered').toBeVisible()
    await expect(button(page, 'Comprobar')).toHaveCount(0)

    // Without pressing anything: returning to the tab asks whose session it is.
    await review(page, file)
    await expect(reviewed(page)).toContainText('Secreto')
    await signInAs(context, 'viewer')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(alert(page)).toContainText('Tu cuenta no puede administrar los productos.')
    expect(await page.content()).not.toContain('Secreto')
    expect(catalog()).toBe(before)
  })

  test('the template, downloaded and imported; its products are searched, printed and scanned', async ({ page, context }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => { window.print = () => {} })
    await open(page, context)
    for (const [name, format] of [['Descargar plantilla de Excel', 'xlsx'], ['Descargar plantilla CSV', 'csv']] as const) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name }).click()])
      expect(download.suggestedFilename()).toBe(`importar-productos.${format}`)
      await review(page, { name: `importar-productos.${format}`, mimeType: '', buffer: readFileSync(await download.path()) })
      await expect(reviewed(page)).toHaveCount(3)
      await button(page, 'Cancelar').click()
    }
    await review(page, FILES.xlsx([['000RUTA', 'Medallón importado', '', 'sí'], ['000RUTB', 'Inactivo', '', 'no']]))
    await button(page, 'Importar…').click()
    await button(page, 'Sí, importar').click()
    await expect(receipt(page)).toBeVisible()

    await page.goto('/etiquetas')
    await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
    await page.getByLabel('Producto').fill('000RU')
    await expect(page.getByRole('option')).toHaveCount(1)
    await page.getByRole('option', { name: /000RUTA/ }).click()
    await button(page, 'Imprimir').click()
    await page.waitForURL(/\/etiquetas\/imprimir/)
    await expect(page.getByTestId('label')).toContainText('000RUTA')
    const id = Number(sql('SELECT id FROM public.stock_pieces'))
    await launchWithCamera([[labelOf(id), 3]], async (camera) => {
      await signInAs(camera, 'editor')
      const phone = await camera.newPage()
      await phone.goto('/')
      await chooseRack(phone, 'A14')
      await button(phone, 'Empezar a escanear').click()
      await expect(phone.getByRole('alertdialog')).toContainText(`¿Agregar 000RUTA No. ${formatPieceNumber(id)} al rack A14?`)
      await phone.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
      await expect(phone.getByRole('list', { name: 'Escaneadas' }).getByRole('listitem')).toHaveText([/✓.*A14/])
    })
  })
}

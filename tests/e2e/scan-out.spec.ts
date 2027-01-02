import { expect, test, type Page, type Route } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { PRODUCT, asRole, printLabels, sql } from '../api/fixtures.ts'
import { labelOf } from '../api/session.ts'
import { rackPicker, signInAs } from './helpers.ts'
import { launchWithCamera } from './qr-video.ts'

const no = (id: number) => `No. ${formatPieceNumber(id)}`
const states = () =>
  sql(`SELECT string_agg(concat_ws('@', status, ubicacion), ',' ORDER BY id) FROM public.stock_pieces`)
const putIn = (id: number) =>
  asRole('admin', `SELECT public.scan_stock_piece_in(${id}, 'A14', gen_random_uuid())`)
const sell = (id: number) =>
  asRole('admin', `SELECT public.scan_stock_pieces_out(ARRAY[${id}]::bigint[], 'sold', gen_random_uuid())`)

const list = (page: Page) => page.getByRole('list', { name: 'Etiquetas escaneadas' }).getByRole('listitem')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const review = async (page: Page, count: number, reason = 'Vendida') => {
  await button(page, 'Salida (' + count + ')').click()
  await expect(button(page, 'Confirmar salida')).toBeDisabled()
  await page.getByRole('radio', { name: reason }).check()
}
const save = (page: Page) => button(page, 'Confirmar salida').click()
const type = async (page: Page, id: number) => {
  await page.getByLabel('Número de la etiqueta').fill(String(id))
  await page.getByRole('button', { name: 'Agregar' }).click()
}

async function openOut(page: Page) {
  await page.goto('/')
  await page.getByRole('link', { name: 'Escanear' }).click()
}

test.beforeEach(() => { sql('TRUNCATE public.stock_pieces, public.stock_piece_events') })

test('sold pieces leave the stock only when the button is pressed', async () => {
  const ids = printLabels(3)
  ids.forEach(putIn)
  await launchWithCamera([[labelOf(ids[0]), 1.5], [null, 2], [labelOf(ids[1]), 1.5], [null, 2]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await openOut(page)
    await page.getByRole('button', { name: 'Empezar a escanear' }).click()
    await expect(page.getByRole('button', { name: 'Salida (2)' })).toBeEnabled({ timeout: 15_000 })
    await expect(list(page).first()).toContainText(PRODUCT.code)
    await expect(list(page).first()).toContainText('A14')
    // The video starts over: both are scanned again, and stay listed once.
    await page.waitForTimeout(7000)
    await expect(list(page)).toHaveCount(2)
    expect(states()).toBe('in_rack@A14,in_rack@A14,in_rack@A14')

    await review(page, 2)
    await save(page)
    await expect(page.getByText('Salida registrada: 2 piezas por venta')).toBeVisible()
    expect(states()).toBe('sold,sold,in_rack@A14')

    await page.goto('/lista-inventario')
    await expect(page.getByRole('tabpanel').locator('dl > div').filter({ hasText: 'En racks' })).toHaveText('En racks1')
  })
})

test('unavailable labels can be reviewed and removed but never processed', async ({ page, context }) => {
  const [sold, cancelled] = printLabels(2)
  putIn(sold)
  sell(sold)
  asRole('admin', `SELECT public.cancel_stock_label(${cancelled}, gen_random_uuid())`)
  await signInAs(context, 'editor')
  await openOut(page)
  for (const id of [sold, cancelled, 999999]) await type(page, id)
  await expect(list(page)).toContainText(['Ya salió del inventario', 'Etiqueta cancelada', 'Esta etiqueta no existe'])
  for (const action of ['Entrada', 'Mover', 'Salida']) await expect(button(page, action + ' (0)')).toBeDisabled()
  await button(page, 'Quitar No. 999999').click()
  await expect(list(page)).toHaveCount(2)
  expect(states()).toBe('sold,cancelled')
})

for (const width of [320, 1280]) {
  test(`mixed group, cancel, subset move and broken exit at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 })
    const [fresh, move, broken] = printLabels(3)
    putIn(move)
    putIn(broken)
    await signInAs(context, 'editor')
    await openOut(page)
    await type(page, fresh)
    await expect(button(page, 'Entrada (1)')).toBeEnabled()
    await expect(button(page, 'Mover (0)')).toBeDisabled()
    await expect(button(page, 'Salida (0)')).toBeDisabled()
    for (const id of [move, broken, fresh]) await type(page, id)
    await expect(list(page)).toContainText([no(fresh), no(move), no(broken)])
    await expect(button(page, 'Mover (2)')).toBeEnabled()
    await expect(button(page, 'Salida (2)')).toBeEnabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await button(page, 'Entrada (1)').click()
    await expect(page.getByRole('checkbox')).toHaveCount(1)
    const area = page.getByLabel('Área de destino')
    const rack = page.getByLabel('Rack de destino')
    await expect(rack).toBeDisabled()
    await area.selectOption({ label: 'A' })
    await rack.selectOption({ label: 'A14' })
    await area.selectOption({ label: 'B' })
    await expect(button(page, 'Confirmar entrada')).toBeDisabled()
    await button(page, 'Cancelar').click()
    await expect(list(page)).toHaveCount(3)
    expect(states()).toBe('printed,in_rack@A14,in_rack@A14')
    await button(page, 'Entrada (1)').click()
    await area.selectOption({ label: 'A' })
    await rack.selectOption({ label: 'A14' })
    await button(page, 'Confirmar entrada').click()
    await expect(list(page)).toHaveCount(2)
    await expect(button(page, 'Entrada (0)')).toBeDisabled()
    await button(page, 'Mover (2)').click()
    await area.selectOption({ label: 'A' })
    await rack.selectOption({ label: 'A14' })
    await expect(button(page, 'Confirmar movimiento')).toBeDisabled()
    await area.selectOption({ label: 'B' })
    await rack.selectOption({ label: 'B35' })
    await page.getByRole('checkbox', { name: new RegExp(no(broken)) }).uncheck()
    await button(page, 'Confirmar movimiento').click()
    await expect(list(page)).toContainText([no(broken)])
    await review(page, 1, 'Rota')
    await button(page, 'Cancelar').click()
    expect(states()).toBe('in_rack@A14,in_rack@B35,in_rack@A14')
    await review(page, 1, 'Rota')
    await save(page)
    await expect(page.getByText('No quedan etiquetas pendientes.')).toBeVisible()
    expect(states()).toBe('in_rack@A14,in_rack@B35,broken')
    expect(sql(`SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events
      WHERE actor = 'editor@example.test' AND action <> 'printed'`)).toBe('scanned_in,moved,broken')
  })
}

test('a lost reply locks the group through sign-out and reload, then retries once', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  for (const id of ids) await type(page, id)
  await review(page, 2)
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/pieces/batch') && request.postDataJSON().action === 'sold') sent.push(request.postDataJSON().scan_id)
  })
  await page.route('**/api/pieces/batch', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  await save(page)
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Sin conexión')
  await expect(page.getByLabel('Número de la etiqueta')).toHaveCount(0)
  await context.clearCookies()
  await button(page, 'Reintentar').click()
  await expect(page.getByText(/Tu sesión terminó.*Todavía no se sabe/)).toBeVisible()
  await signInAs(context, 'editor')
  page.once('dialog', (question) => question.accept())
  await page.reload()
  await expect(page.getByText('Confirmación pendiente')).toBeVisible()
  await button(page, 'Reintentar').click()
  await expect(page.getByText('Salida registrada: 2 piezas por venta')).toBeVisible()
  expect(sent).toHaveLength(3)
  expect(new Set(sent).size).toBe(1)
  expect(sql("SELECT count(*) FROM public.stock_piece_events WHERE action = 'sold'")).toBe('2')
})

test('a concurrent sale stops the entire group, then only the remaining piece can exit', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  for (const id of ids) await type(page, id)
  await review(page, 2)
  sell(ids[0])
  await save(page)
  await expect(page.getByRole('main').getByRole('alert')).toContainText('No se guardó el grupo')
  await expect(list(page).first()).toContainText('Ya salió del inventario')
  expect(states()).toBe('sold,in_rack@A14')
  await review(page, 1)
  await save(page)
  await expect(page.getByText('Salida registrada: 1 pieza por venta')).toBeVisible()
  await expect(list(page)).toContainText([no(ids[0])])
  expect(states()).toBe('sold,sold')
})

test('leaving asks first and restores pending numbers only for the same user', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn(id)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, id)
  await expect(list(page)).toHaveCount(1)
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('link', { name: 'Racks' }).click()
  await expect(list(page)).toHaveCount(1)
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('link', { name: 'Racks' }).click()
  await expect(rackPicker(page)).toBeVisible()
  await signInAs(context, 'admin')
  await page.goto('/escanear')
  await expect(button(page, 'Salida (0)')).toBeDisabled()
  await signInAs(context, 'editor')
  await page.reload()
  await expect(list(page)).toContainText([no(id)])
  expect(states()).toBe('in_rack@A14')
})

test('a slow scan cannot be left out and an interrupted save survives reload', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, ids[0])
  await expect(button(page, 'Salida (1)')).toBeEnabled()
  const slowly = async (route: Route) => {
    const response = await route.fetch()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.fulfill({ response }).catch(() => {})
  }
  await page.route('**/api/pieces/batch', slowly)
  await type(page, ids[1])
  await expect(button(page, 'Salida (1)')).toBeDisabled()
  await review(page, 2)
  await save(page)
  await expect(page.getByText('Guardando…')).toBeVisible()
  page.once('dialog', (question) => question.accept())
  await page.reload()
  await expect(page.getByText('Todavía no se sabe')).toBeVisible()
  await button(page, 'Reintentar').click()
  await expect(page.getByText('Salida registrada: 2 piezas por venta')).toBeVisible()
  expect(sql("SELECT count(*) FROM public.stock_piece_events WHERE action = 'sold'")).toBe('2')
})

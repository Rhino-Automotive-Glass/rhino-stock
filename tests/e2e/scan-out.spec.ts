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

const list = (page: Page) => page.getByRole('list', { name: 'Por salir' }).getByRole('listitem')
const save = (page: Page) => page.getByRole('button', { name: /^Registrar salida/ })
const alert = (page: Page) => page.getByRole('alertdialog')
const type = async (page: Page, id: number) => {
  await page.getByLabel('Número de la etiqueta').fill(String(id))
  await page.getByRole('button', { name: 'Agregar' }).click()
}

async function openOut(page: Page, reason = 'Vendida') {
  await page.goto('/')
  await page.getByRole('link', { name: 'Salida' }).click()
  await page.getByRole('radio', { name: reason }).check()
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
    await expect(page.getByRole('button', { name: 'Registrar salida (2)' })).toBeEnabled({ timeout: 15_000 })
    await expect(list(page).first()).toContainText(PRODUCT.code)
    await expect(list(page).first()).toContainText('A14')
    // The video starts over: both are scanned again, and stay listed once.
    await page.waitForTimeout(7000)
    await expect(list(page)).toHaveCount(2)
    expect(states()).toBe('in_rack@A14,in_rack@A14,in_rack@A14')

    await save(page).click()
    await expect(page.getByText('Salida registrada: 2 piezas (vendidas)')).toBeVisible()
    expect(states()).toBe('sold,sold,in_rack@A14')

    await page.goto('/lista-inventario')
    await expect(page.getByRole('tabpanel').locator('dl > div').filter({ hasText: 'En racks' })).toHaveText('En racks1')
  })
})

test('pieces that already left, cancelled labels and unknown numbers are not listed', async ({ page, context }) => {
  const [sold, cancelled] = printLabels(2)
  putIn(sold)
  sell(sold)
  asRole('admin', `SELECT public.cancel_stock_label(${cancelled}, gen_random_uuid())`)
  await signInAs(context, 'editor')
  await openOut(page)
  for (const [id, message] of [
    [sold, `${no(sold)} ya salió del stock (vendida)`],
    [cancelled, `La etiqueta ${no(cancelled)} está cancelada`],
    [999999, 'Esta etiqueta no existe'],
  ] as const) {
    await type(page, id)
    await expect(alert(page)).toContainText(message)
    await alert(page).getByRole('button', { name: 'Entendido' }).click()
  }
  await expect(list(page)).toHaveCount(0)
  await expect(save(page)).toBeDisabled()
})

test('a piece that never reached a rack is flagged, and any piece can be removed', async ({ page, context }) => {
  const [racked, printed] = printLabels(2)
  putIn(racked)
  await signInAs(context, 'editor')
  await openOut(page, 'Rota')
  await type(page, racked)
  await type(page, printed)
  await expect(list(page)).toHaveCount(2)
  await expect(list(page).filter({ hasText: no(printed) })).toContainText('Nunca se escaneó en un rack')
  await page.getByRole('button', { name: `Quitar ${no(racked)}` }).click()
  await expect(list(page)).toHaveCount(1)
  await save(page).click()
  await expect(page.getByText('Salida registrada: 1 pieza (rota)')).toBeVisible()
  expect(states()).toBe('in_rack@A14,broken')
})

test('a lost answer is retried as the same list, and the list cannot change meanwhile', async ({ page, context }) => {
  const [late, ...ids] = printLabels(3)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, ids[0])
  await type(page, ids[1])
  await expect(list(page)).toHaveCount(2)

  // It is saved, but the answer never arrives: nobody knows yet.
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/pieces/out')) sent.push(request.postDataJSON().scan_id)
  })
  await page.route('**/api/pieces/out', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  await save(page).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Sin conexión' })).toBeVisible()
  await expect(list(page)).toHaveCount(2)
  await expect(page.getByText(/Salida registrada/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: `Quitar ${no(ids[0])}` })).toBeDisabled()
  await expect(page.getByRole('radio', { name: 'Rota' })).toBeDisabled()
  await type(page, late)
  await expect(page.getByText('Primero termina de registrar esta salida')).toBeVisible()
  await expect(list(page)).toHaveCount(2)

  await save(page).click()
  await expect(page.getByText('Salida registrada: 2 piezas (vendidas)')).toBeVisible()
  expect(sent).toHaveLength(2)
  expect(sent[0]).toBe(sent[1])
  expect(sql(`SELECT count(*) FROM public.stock_piece_events WHERE action = 'sold'`)).toBe('2')
})

test('if another phone sells one of them first, nothing is saved and that one is marked', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, ids[0])
  await type(page, ids[1])
  await expect(list(page)).toHaveCount(2)
  sell(ids[0])
  await save(page).click()
  await expect(page.getByRole('alert').filter({ hasText: 'No se registró la salida' })).toBeVisible()
  await expect(list(page).filter({ hasText: no(ids[0]) })).toContainText('Ya salió del stock')
  await expect(list(page).filter({ hasText: no(ids[1]) })).not.toContainText('Ya salió del stock')
  expect(states()).toBe('sold,in_rack@A14')

  await page.getByRole('button', { name: `Quitar ${no(ids[0])}` }).click()
  await save(page).click()
  await expect(page.getByText('Salida registrada: 1 pieza (vendida)')).toBeVisible()
  expect(states()).toBe('sold,sold')
})

test('switching to Entrada with pieces in the list asks first', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn(id)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, id)
  await expect(list(page)).toHaveCount(1)

  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('link', { name: 'Entrada' }).click()
  await expect(list(page)).toHaveCount(1)

  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('link', { name: 'Entrada' }).click()
  await expect(rackPicker(page)).toBeVisible()
  expect(states()).toBe('in_rack@A14')
})

test('a piece scanned just before saving is not left out', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, ids[0])
  await expect(list(page)).toHaveCount(1)

  const slowly = async (route: Route) => {
    await new Promise((resolve) => setTimeout(resolve, 800))
    await route.continue()
  }
  await page.route(/\/api\/pieces\/(\d+|out)$/, slowly)
  await type(page, ids[1])
  await expect(page.getByRole('button', { name: 'Buscando...' })).toBeDisabled()
  await page.getByRole('button', { name: 'Registrar salida (2)' }).click()
  // While it is saving, the list is what was sent.
  await expect(page.getByLabel('Número de la etiqueta')).toBeDisabled()
  await expect(page.getByText('Salida registrada: 2 piezas (vendidas)')).toBeVisible()
  await expect(list(page)).toHaveCount(0)
  expect(states()).toBe('sold,sold')
})

test('after a lost answer, only an answer about the list unlocks it', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, ids[0])
  await type(page, ids[1])
  await expect(list(page)).toHaveCount(2)
  await page.route('**/api/pieces/out', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  await save(page).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Sin conexión' })).toBeVisible()

  // The session ends: that says nothing about the first try, which was saved.
  await context.clearCookies()
  await save(page).click()
  const error = page.getByRole('alert').filter({ hasText: 'Tu sesión terminó' })
  await expect(error).toContainText('Todavía no se sabe si la salida se guardó')
  const isLocked = async () => {
    await expect(page.getByRole('button', { name: `Quitar ${no(ids[0])}` })).toBeDisabled()
    await expect(page.getByRole('radio', { name: 'Rota' })).toBeDisabled()
  }
  await isLocked()

  await signInAs(context, 'editor')
  page.once('dialog', (question) => question.accept())
  await page.reload()
  await expect(list(page)).toHaveCount(2)
  await isLocked()
  await save(page).click()
  await expect(page.getByText('Salida registrada: 2 piezas (vendidas)')).toBeVisible()
  expect(sql(`SELECT count(*) FROM public.stock_piece_events WHERE action = 'sold'`)).toBe('2')
})

test('going back, or reloading, keeps the list for the same person only', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page, 'Rota')
  await type(page, ids[0])
  await type(page, ids[1])
  await expect(list(page)).toHaveCount(2)

  const isKept = async () => {
    await expect(list(page)).toHaveCount(2)
    await expect(page.getByRole('radio', { name: 'Rota' })).toBeChecked()
    await expect(page.getByText('Esta lista quedó sin registrar')).toBeVisible()
  }
  await page.goBack()
  await expect(rackPicker(page)).toBeVisible()
  await page.getByRole('link', { name: 'Salida' }).click()
  await isKept()
  page.once('dialog', (question) => question.accept())
  await page.reload()
  await isKept()

  await signInAs(context, 'admin')
  page.once('dialog', (question) => question.accept())
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Rota' })).not.toBeChecked()
  await expect(list(page)).toHaveCount(0)

  await signInAs(context, 'editor')
  await page.reload()
  await isKept()
  await save(page).click()
  await expect(page.getByText('Salida registrada: 2 piezas (rotas)')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Rota' })).not.toBeChecked()
  await expect(list(page)).toHaveCount(0)
})

test('leaving while it is saving keeps the list locked until the answer is known', async ({ page, context }) => {
  const ids = printLabels(2)
  ids.forEach(putIn)
  await signInAs(context, 'editor')
  await openOut(page)
  await type(page, ids[0])
  await type(page, ids[1])
  await expect(list(page)).toHaveCount(2)
  await page.route('**/api/pieces/out', async (route) => {
    const response = await route.fetch()
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await route.fulfill({ response }).catch(() => {}) // the page is gone
  }, { times: 1 })
  await save(page).click()
  await expect(page.getByRole('button', { name: 'Guardando...' })).toBeVisible()
  page.once('dialog', (question) => question.accept())
  await page.reload()

  await expect(page.getByText('Todavía no se sabe si la salida se guardó')).toBeVisible()
  await expect(page.getByRole('button', { name: `Quitar ${no(ids[0])}` })).toBeDisabled()
  await save(page).click()
  await expect(page.getByText('Salida registrada: 2 piezas (vendidas)')).toBeVisible()
  expect(sql(`SELECT count(*) FROM public.stock_piece_events WHERE action = 'sold'`)).toBe('2')
})

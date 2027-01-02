import { expect, test, type Page } from '@playwright/test'
import { asRole, printLabels, sql } from '../api/fixtures.ts'
import { chooseRack, listen, loudness, record, signInAs } from './helpers.ts'

const alert = (page: Page) => page.getByRole('alertdialog')
const type = async (page: Page, id: number) => {
  await page.getByLabel('Número de la etiqueta').fill(String(id))
  await page.getByRole('button', { name: 'Agregar' }).click()
}
const openIn = async (page: Page) => {
  await page.goto('/')
  await chooseRack(page, 'A14')
}
const openOut = async (page: Page) => {
  await page.goto('/escanear')
}
const reviewOut = async (page: Page) => {
  await page.getByRole('button', { name: 'Salida (1)' }).click()
  await page.getByRole('radio', { name: 'Vendida' }).check()
}
const rising = (pitches: number[]) => pitches.every((pitch, i) => i === 0 || pitch > pitches[i - 1])

test.beforeEach(() => { sql('TRUNCATE public.stock_pieces, public.stock_piece_events') })

test('going out of the rack sounds like going in, backwards', async ({ page, context }) => {
  const [id] = printLabels(1)
  const pitches = await listen(context)
  await signInAs(context, 'editor')
  await openIn(page)
  await type(page, id)
  await expect(alert(page)).toContainText('¿Agregar')
  const scannedIn = await pitches(page)
  await alert(page).getByRole('button', { name: 'Sí', exact: true }).click()
  await expect(page.getByText('1 pieza guardada')).toBeVisible()
  const savedIn = (await pitches(page)).slice(scannedIn.length)
  expect(scannedIn.length, 'one note has no direction').toBeGreaterThan(1)
  expect(savedIn.length).toBeGreaterThan(scannedIn.length)
  expect([rising(scannedIn), rising(savedIn)]).toEqual([true, true])

  await openOut(page)
  await type(page, id)
  await expect(page.getByRole('button', { name: 'Salida (1)' })).toBeEnabled()
  const scannedOut = await pitches(page)
  expect(scannedOut).toEqual(scannedIn)

  await type(page, id)
  await expect(page.getByText('ya está en la lista')).toBeVisible()
  expect(await pitches(page), 'a piece that is already listed makes no sound').toEqual(scannedOut)

  await reviewOut(page)
  await page.getByRole('button', { name: 'Confirmar salida' }).click()
  await expect(page.getByText('Salida registrada')).toBeVisible()
  expect((await pitches(page)).slice(scannedOut.length)).toEqual(savedIn.toReversed())
})

test('the exit sound does not wait for the connection, and a warning is not mistaken for it', async ({ page, context }) => {
  const [id] = printLabels(1)
  asRole('admin', `SELECT public.cancel_stock_label(${id}, gen_random_uuid())`)
  const pitches = await listen(context)
  await signInAs(context, 'editor')
  await openOut(page)
  let answer = () => {}
  const isHeld = new Promise<void>((resolve) => { answer = resolve })
  await page.route('**/api/pieces/batch', async (route) => { await isHeld; await route.continue() })
  await type(page, id)
  await expect(page.getByText('Verificando etiquetas…')).toBeVisible()
  const scanned = await pitches(page)
  expect(scanned.length).toBeGreaterThan(1)

  answer()
  await expect(page.getByText('Etiqueta cancelada')).toBeVisible()
  const warning = (await pitches(page)).slice(scanned.length)
  expect(warning.length).toBeGreaterThan(1)
  expect(new Set(warning).size, 'a warning does not go up or down').toBe(1)
  expect(Math.max(...warning)).toBeLessThan(Math.min(...scanned) / 2)
})

test('every sound is loud', async ({ page, context }) => {
  const [id] = printLabels(1)
  const tape = await record(context)
  await signInAs(context, 'editor')
  const levels: Record<string, number> = {}
  const measure = async (name: string) => { levels[name] = loudness(await tape(page)) }

  await openIn(page)
  await type(page, id)
  await expect(alert(page)).toContainText('¿Agregar')
  await measure('scanned in')
  await alert(page).getByRole('button', { name: 'Sí', exact: true }).click()
  await expect(page.getByText('1 pieza guardada')).toBeVisible()
  await measure('saved in')

  await openOut(page)
  await type(page, id)
  await expect(page.getByRole('button', { name: 'Salida (1)' })).toBeEnabled()
  await measure('scanned out')
  await reviewOut(page)
  await page.route('**/api/pieces/batch', (route) => route.abort())
  await page.getByRole('button', { name: 'Confirmar salida' }).click()
  await expect(page.getByText('Todavía no se sabe')).toBeVisible()
  await measure('warning')
  await page.unroute('**/api/pieces/batch')
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.getByText('Salida registrada')).toBeVisible()
  await measure('saved out')

  for (const [name, level] of Object.entries(levels)) expect(level, name).toBeGreaterThan(0.7)
})

import { expect, test, type Page } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { OTHER_PRODUCT, PRODUCT, asRole, printLabels, sql } from '../api/session.ts'
import { signInAs, stubProductSearch } from './helpers.ts'

const no = (id: number) => `No. ${formatPieceNumber(id)}`
const free = (page: Page) => page.getByRole('region', { name: 'Libres para usar' })
const used = (page: Page) => page.getByRole('region', { name: 'Asignadas' })
const chips = (list: ReturnType<typeof free>) => list.getByRole('button', { name: /^No\./ })
const putIn = (id: number, rack: string) =>
  asRole('editor', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`)
const history = (id: number) =>
  sql(`SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = ${id}`)

test.beforeEach(async ({ page }) => {
  sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
  await page.addInitScript(() => { window.print = () => {} })
})

test('free and assigned labels side by side, grouped by product', async ({ page, context }) => {
  const [first, second, third] = printLabels(3)
  putIn(third, 'A14')
  await signInAs(context, 'editor')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/etiquetas')

  await expect(free(page).getByRole('heading', { level: 3 })).toHaveText(/^Libres para usar\s*2$/)
  await expect(used(page).getByRole('heading', { level: 3 })).toHaveText(/^Asignadas\s*1$/)
  await expect(free(page)).toContainText(`${PRODUCT.code}2`)
  await expect(chips(free(page))).toHaveText([no(first), no(second)])
  await expect(chips(used(page))).toHaveText([`${no(third)}A14`])
  await expect(chips(used(page))).toHaveAccessibleName(`${no(third)}, en A14`)
  const left = (await free(page).boundingBox())!
  const right = (await used(page).boundingBox())!
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width)
  await expect(page.getByRole('tablist')).toHaveCount(0)
})

test('on a phone the two lists are two tabs', async ({ page, context }) => {
  const [, , third] = printLabels(3)
  putIn(third, 'A14')
  await signInAs(context, 'editor')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/etiquetas')

  await expect(page.getByRole('tab')).toHaveText(['Libres (2)', 'Asignadas (1)'])
  await expect(page.getByRole('tab', { name: 'Libres (2)' })).toHaveAttribute('aria-selected', 'true')
  await expect(free(page)).toBeVisible()
  await expect(used(page)).toBeHidden()
  await page.getByRole('tab', { name: 'Asignadas (1)' }).click()
  await expect(used(page)).toBeVisible()
  await expect(free(page)).toBeHidden()
})

test('search finds a label by its number or a product, also outside what is shown', async ({ page, context }) => {
  const ids = printLabels(32)
  putIn(ids[31], 'B35')
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')
  await expect(chips(free(page))).toHaveCount(30)
  await expect(free(page)).toContainText('y 1 más')

  const search = page.getByLabel('Buscar etiqueta')
  await search.fill(String(ids[31]))
  await search.press('Enter')
  await page.waitForURL(new RegExp(`q=${ids[31]}`))
  await expect(chips(used(page))).toHaveText([`${no(ids[31])}B35`])
  await expect(chips(free(page))).toHaveCount(0)
  await expect(free(page)).toContainText('Ninguna coincide')

  await search.fill(' rq0000 ')
  await search.press('Enter')
  await expect(chips(free(page))).toHaveCount(30)
  await expect(chips(used(page))).toHaveCount(1)
  await search.fill('ZZZ')
  await search.press('Enter')
  await expect(chips(free(page))).toHaveCount(0)
  await page.getByRole('link', { name: 'Quitar búsqueda' }).click()
  await page.waitForURL(/\/etiquetas$/)
})

test('a label opens in a window with what can be done with it', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')
  await chips(free(page)).first().click()

  const label = page.getByRole('dialog')
  await expect(label.getByRole('heading', { name: no(id) })).toBeVisible()
  await expect(label).toContainText(PRODUCT.code)
  await expect(label).toContainText('Libre para usar')
  await expect(label.getByRole('button')).toHaveText(['Reimprimir', 'Corregir producto', 'Cancelar etiqueta', 'Cerrar'])
  await expect(label.getByRole('link', { name: 'Ver historial' })).toHaveAttribute('href', `/p/${id}`)
  await page.keyboard.press('Escape')
  await expect(label).toHaveCount(0)
})

test('correcting the product of a label, then printing it again', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn(id, 'A14')
  await signInAs(context, 'editor')
  await stubProductSearch(page)
  await page.goto('/etiquetas')
  await chips(used(page)).first().click()
  const label = page.getByRole('dialog')
  await label.getByRole('button', { name: 'Corregir producto' }).click()

  const save = label.getByRole('button', { name: /^Corregir a/ })
  await expect(save).toHaveCount(0)
  await label.getByLabel('Producto').fill('RS00')
  await page.getByRole('option', { name: /RS00170GT/ }).click()
  await expect(label).toContainText(`La etiqueta impresa dice ${PRODUCT.code}`)
  await save.click()

  await page.waitForURL(`/etiquetas/imprimir?pieza=${id}`)
  await expect(page.getByTestId('label')).toContainText(OTHER_PRODUCT.code)
  expect(history(id)).toBe('printed,scanned_in,corrected,reprinted')
  expect(sql(`SELECT concat_ws('@', etiquetado, status, ubicacion) FROM public.stock_pieces WHERE id = ${id}`))
    .toBe(`${OTHER_PRODUCT.code}@in_rack@A14`)
})

test('choosing the product it already has changes nothing', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await stubProductSearch(page)
  await page.goto('/etiquetas')
  await chips(free(page)).first().click()
  const label = page.getByRole('dialog')
  await label.getByRole('button', { name: 'Corregir producto' }).click()
  await label.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await expect(label.getByRole('button', { name: `Corregir a ${PRODUCT.code}` })).toBeDisabled()
  await expect(label).toContainText('Ya es ese producto')
  expect(history(id)).toBe('printed')
})

test('the page of a piece corrects its product and shows it in its history', async ({ page, context }) => {
  const [id, sold] = printLabels(2)
  putIn(id, 'A14')
  putIn(sold, 'A14')
  asRole('editor', `SELECT public.scan_stock_pieces_out(ARRAY[${sold}]::bigint[], 'sold', gen_random_uuid())`)
  const correct = page.getByRole('button', { name: 'Corregir producto' })

  await signInAs(context, 'viewer')
  await page.goto(`/p/${id}`)
  await expect(page.getByRole('heading', { name: PRODUCT.code })).toBeVisible()
  await expect(correct).toHaveCount(0)

  await signInAs(context, 'editor')
  await stubProductSearch(page)
  await page.goto(`/p/${sold}`)
  await expect(page.getByTestId('status')).toHaveText('Vendida')
  await expect(correct).toHaveCount(0)

  await page.goto(`/p/${id}`)
  await correct.click()
  await expect(page.getByText(`La etiqueta impresa dice ${PRODUCT.code}`)).toBeVisible()
  await page.getByLabel('Producto').fill('RS00')
  await page.getByRole('option', { name: /RS00170GT/ }).click()
  await page.getByRole('button', { name: `Corregir a ${OTHER_PRODUCT.code}` }).click()
  await page.waitForURL(`/etiquetas/imprimir?pieza=${id}`)

  await page.goto(`/p/${id}`)
  await expect(page.getByRole('heading', { name: OTHER_PRODUCT.code })).toBeVisible()
  await expect(page.getByTestId('status')).toHaveText('En rack A14')
  await expect(page.getByRole('region', { name: 'Historial' })).toContainText(
    `Producto corregido: ${PRODUCT.code} → ${OTHER_PRODUCT.code}`
  )
})

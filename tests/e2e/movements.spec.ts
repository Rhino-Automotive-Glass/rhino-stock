import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { OTHER_PRODUCT, PRODUCT, asRole, printLabels, resetRacks, sql } from '../api/fixtures.ts'
import { signInAs } from './helpers.ts'

const no = (id: number) => `No. ${formatPieceNumber(id)}`
const bar = (page: Page) => page.getByRole('navigation', { name: 'Principal' })
const table = (page: Page) => page.getByRole('table', { name: 'Movimientos' })
const rows = (page: Page) => table(page).getByRole('row').filter({ has: page.getByRole('link') })
const filters = (page: Page) => page.getByRole('search', { name: 'Filtrar movimientos' })
const hands = (page: Page) => page.getByRole('region', { name: 'En mano ahora' })

const putIn = (ids: number[], rack: string, role: 'admin' | 'editor' = 'admin') =>
  ids.forEach((id) => asRole(role, `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`))
const pickUp = (role: 'admin' | 'editor', ids: number[]) =>
  asRole(role, `SELECT public.pick_up_stock_pieces(ARRAY[${ids.join(',')}]::bigint[], gen_random_uuid())`)
const putDown = (role: 'admin' | 'editor', ids: number[], rack: string) =>
  asRole(role, `SELECT public.put_down_stock_pieces(ARRAY[${ids.join(',')}]::bigint[], '${rack}', gen_random_uuid())`)
const sell = (ids: number[]) =>
  asRole('admin', `SELECT public.scan_stock_pieces_out(ARRAY[${ids.join(',')}]::bigint[], 'sold', gen_random_uuid())`)
const printOther = (quantity: number) =>
  asRole('editor', `SELECT id FROM public.print_stock_labels('${OTHER_PRODUCT.id}', ${quantity}, gen_random_uuid())`)
    .split('\n').map(Number)

test.beforeEach(resetRacks)
test.afterAll(resetRacks)

test('who confirms counts sees Movimientos; an editor does not', async ({ page, context }) => {
  for (const role of ['admin', 'quality_assurance'] as const) {
    await signInAs(context, role)
    await page.goto('/lista-inventario')
    await bar(page).getByRole('link', { name: 'Movimientos' }).click()
    await page.waitForURL('/movimientos')
    await expect(page.getByRole('heading', { name: 'Movimientos', level: 2 })).toBeVisible()
    await expect(bar(page).locator('[aria-current="page"]')).toHaveText(['Movimientos'])
  }
  await expect(bar(page).getByRole('link')).toHaveText(['Inventario', 'Movimientos'])

  await signInAs(context, 'editor')
  await page.goto('/movimientos')
  await expect(bar(page).getByRole('link', { name: 'Movimientos' })).toHaveCount(0)
  await expect(page.getByText('Tu cuenta no puede ver los movimientos.')).toBeVisible()
  await expect(table(page)).toHaveCount(0)
  expect((await page.request.get('/movimientos/csv')).status()).toBe(403)
})

test('each row says what happened, from where, to where and who did it', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn([id], 'A14')
  pickUp('editor', [id])
  pickUp('admin', [id])
  putDown('admin', [id], 'B35')
  sell([id])
  await signInAs(context, 'admin')
  await page.goto('/movimientos')

  await expect(table(page).getByRole('rowheader')).toHaveText([/^Hoy, \p{L}+ \d+ de \p{L}+$/u])
  const piece = `${no(id)}\\s*${PRODUCT.code}`
  await expect(rows(page)).toHaveText([
    new RegExp(`^\\d{2}:\\d{2}\\s*Salida: vendida\\s*${piece}\\s*B35 \\(B\\)\\s*fuera\\s*admin@example.test$`),
    new RegExp(`^\\d{2}:\\d{2}\\s*Dejada\\s*${piece}\\s*mano de admin@example.test\\s*B35 \\(B\\)\\s*admin@example.test$`),
    new RegExp(`^\\d{2}:\\d{2}\\s*Tomada\\s*${piece}\\s*mano de editor@example.test\\s*mano de admin@example.test\\s*admin@example.test$`),
    new RegExp(`^\\d{2}:\\d{2}\\s*Levantada\\s*${piece}\\s*A14 \\(A\\)\\s*mano de editor@example.test\\s*editor@example.test$`),
    new RegExp(`^\\d{2}:\\d{2}\\s*Entrada\\s*${piece}\\s*nueva\\s*A14 \\(A\\)\\s*admin@example.test$`),
    new RegExp(`^\\d{2}:\\d{2}\\s*Impresa\\s*${piece}\\s*editor@example.test$`),
  ])
  await rows(page).first().getByRole('link', { name: no(id) }).click()
  await page.waitForURL(`/p/${id}`)
})

test('a pick-up from the rack window is marked as not scanned', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn([id], 'A14')
  asRole('editor', `SELECT public.pick_up_stock_pieces(ARRAY[${id}]::bigint[], gen_random_uuid(), false, (SELECT id FROM public.stock_racks WHERE name='A14'))`)
  await signInAs(context, 'admin')
  await page.goto('/movimientos')
  await expect(rows(page).first()).toContainText('Levantada')
  await expect(rows(page).first()).toContainText('sin escanear')
})

test('filters narrow the list, live in the URL, and cannot be bent', async ({ page, context }) => {
  const [inA, toB, sold] = printLabels(3)
  const [other] = printOther(1)
  putIn([inA, toB, sold], 'A14')
  putIn([other], 'B 35', 'editor')
  pickUp('editor', [toB])
  putDown('editor', [toB], 'B35')
  sell([sold])
  await signInAs(context, 'admin')
  await page.goto('/movimientos')
  // inA 2, toB 4, sold 3, other 2.
  await expect(rows(page)).toHaveCount(2 + 4 + 3 + 2)

  await filters(page).getByLabel('Rack').selectOption('B35')
  await page.waitForURL(/rack=B35/)
  await expect(rows(page)).toHaveText([/Dejada.*B35/])

  await filters(page).getByLabel('Rack').selectOption('')
  await filters(page).getByLabel('Área').selectOption('B')
  await page.waitForURL((url) => url.searchParams.get('area') === 'B' && !url.searchParams.has('rack'))
  await expect(rows(page)).toHaveText([/Dejada.*B35/, new RegExp(`Entrada.*${OTHER_PRODUCT.code}.*B 35`)])

  await filters(page).getByLabel('Área').selectOption('')
  await filters(page).getByLabel('Acción').selectOption({ label: 'Salidas' })
  await page.waitForURL(/accion=salidas/)
  await expect(rows(page)).toHaveText([new RegExp(`Salida: vendida.*${no(sold)}`)])

  await filters(page).getByLabel('Acción').selectOption('')
  await filters(page).getByLabel('Persona').selectOption('editor@example.test')
  await page.waitForURL(/persona=editor%40example.test/)
  // What the editor did, and what left the editor's hand.
  await expect(rows(page)).toHaveCount(4 + 1 + 2)

  await filters(page).getByLabel('Persona').selectOption('')
  await filters(page).getByLabel('No. de pieza o producto').fill(no(toB))
  await filters(page).getByLabel('No. de pieza o producto').press('Enter')
  await page.waitForURL(/q=/)
  await expect(rows(page)).toHaveCount(4)
  await filters(page).getByLabel('No. de pieza o producto').fill(OTHER_PRODUCT.code.slice(0, 4).toLowerCase())
  await filters(page).getByLabel('No. de pieza o producto').press('Enter')
  await expect(rows(page)).toHaveCount(2)

  // A shared link opens the same view.
  await page.goto(`/movimientos?accion=movimientos&rack=A14`)
  await expect(filters(page).getByLabel('Acción')).toHaveValue('movimientos')
  await expect(rows(page)).toHaveText([/Levantada.*A14/])

  // Values that look like filter syntax match nothing, and break nothing.
  for (const value of ['x),actor.neq.(y', 'a,b', 'say "hi"', 'back\\slash']) {
    await page.goto(`/movimientos?persona=${encodeURIComponent(value)}`)
    await expect(page.getByText('No hay movimientos con estos filtros.')).toBeVisible()
    await page.goto(`/movimientos?rack=${encodeURIComponent(value)}`)
    await expect(page.getByText('No hay movimientos con estos filtros.')).toBeVisible()
  }
})

test('digits find the piece and the numeric product codes that start with them; "No." only the piece', async ({ page, context }) => {
  // Product 000123 (numeric code, leading zeros) exists in every test database.
  const [numeric] = asRole('editor', `SELECT id FROM public.print_stock_labels('10000000-0000-4000-8000-000000000004', 1, gen_random_uuid())`)
    .split('\n').map(Number)
  const [other] = printOther(1)
  await signInAs(context, 'admin')
  const search = async (text: string) => {
    await page.goto(`/movimientos?q=${encodeURIComponent(text)}`)
    await expect(filters(page).getByLabel('No. de pieza o producto')).toHaveValue(text)
  }
  const only = async (id: number, code: string) => {
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first()).toContainText(no(id))
    await expect(rows(page).first()).toContainText(code)
  }

  await search('000')
  await only(numeric, '000123')
  await search(String(other))
  await only(other, OTHER_PRODUCT.code)
  await search(no(numeric))
  await only(numeric, '000123')
  await search('No. 000')
  await expect(rows(page)).toHaveCount(0)
})

test('a period of dates, and "Hoy"', async ({ page, context }) => {
  const [old, recent] = printLabels(2)
  sql(`UPDATE public.stock_piece_events SET created_at = '2026-11-02 18:00:00+00' WHERE piece_id = ${old}`)
  await signInAs(context, 'admin')
  await page.goto('/movimientos?periodo=hoy')
  await expect(rows(page)).toHaveText([new RegExp(no(recent))])
  await page.goto('/movimientos?periodo=fechas&desde=2026-11-01&hasta=2026-11-03')
  await expect(filters(page).getByLabel('Desde')).toHaveValue('2026-11-01')
  await expect(table(page).getByRole('rowheader')).toHaveText([/^lunes 2 de noviembre( de 2026)?$/])
  await expect(rows(page)).toHaveText([new RegExp(`^12:00\\s*Impresa\\s*${no(old)}`)])
})

test('who holds pieces now, and since when; red after a day', async ({ page, context }) => {
  const ids = printLabels(3)
  putIn(ids, 'A14')
  pickUp('editor', [ids[0], ids[1]])
  pickUp('admin', [ids[2]])
  sql(`UPDATE public.stock_piece_events SET created_at = now() - interval '2 days'
       WHERE piece_id = ${ids[0]} AND action = 'picked_up'`)
  await signInAs(context, 'admin')
  await page.goto('/movimientos')

  const editor = hands(page).getByRole('link', { name: /editor@example.test/ })
  const admin = hands(page).getByRole('link', { name: /admin@example.test/ })
  await expect(hands(page).getByRole('link')).toHaveCount(2)
  await expect(editor).toHaveText(/editor@example.test\s*2 piezas\s*desde hace 2 días/)
  await expect(admin).toHaveText(/admin@example.test\s*1 pieza\s*desde hoy \d{2}:\d{2}/)
  const border = (link: typeof editor) => link.evaluate((element) => getComputedStyle(element).borderTopColor)
  expect(await border(editor)).toBe('rgb(220, 38, 38)')
  expect(await border(admin)).not.toBe('rgb(220, 38, 38)')

  await editor.click()
  await page.waitForURL(/persona=editor%40example.test/)
  await expect(filters(page).getByLabel('Persona')).toHaveValue('editor@example.test')
})

test('100 rows at a time, then "Ver más antiguos"', async ({ page, context }) => {
  const ids = [...printLabels(100), ...printLabels(1)]
  await signInAs(context, 'admin')
  await page.goto('/movimientos?accion=etiquetas')
  await expect(rows(page)).toHaveCount(100)
  await expect(rows(page).first()).toContainText(no(ids[100]))
  await page.getByRole('link', { name: 'Ver más antiguos' }).click()
  await page.waitForURL(/antes=/)
  await expect(rows(page)).toHaveText([new RegExp(no(ids[0]))])
  await expect(page.getByRole('link', { name: 'Ver más antiguos' })).toHaveCount(0)
  await expect(filters(page).getByLabel('Acción')).toHaveValue('etiquetas')
})

test('the CSV has the filtered rows', async ({ page, context }) => {
  const [id, other] = printLabels(2)
  putIn([id], 'A14')
  await signInAs(context, 'admin')
  await page.goto('/movimientos?accion=entradas')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Descargar CSV' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^movimientos-\d{4}-\d{2}-\d{2}\.csv$/)
  const csv = await readFile((await download.path())!, 'utf8')
  const lines = csv.replace(/^﻿/, '').trimEnd().split('\r\n')
  expect(lines[0]).toBe('Fecha,Hora,Acción,Pieza,Producto,De,A,Persona,Sin escanear')
  expect(lines.slice(1)).toEqual([
    expect.stringMatching(new RegExp(`^\\d{4}-\\d{2}-\\d{2},\\d{2}:\\d{2},Entrada,${formatPieceNumber(id)},${PRODUCT.code},nueva,A14 \\(A\\),admin@example.test,$`)),
  ])
  expect(csv).not.toContain(formatPieceNumber(other))
})

test('on a phone the rows are cards, without sideways scrolling', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn([id], 'A14')
  pickUp('editor', [id])
  await page.setViewportSize({ width: 390, height: 844 })
  await signInAs(context, 'admin')
  await page.goto('/movimientos')
  await expect(table(page)).toBeHidden()
  const cards = page.getByRole('list', { name: 'Movimientos' }).getByRole('listitem')
  await expect(cards).toHaveCount(3)
  await expect(cards.first()).toContainText('Levantada')
  await expect(cards.first()).toContainText('A14 (A) → mano de editor@example.test')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('area filters and CSV retain original locations after rack and area changes', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn([id], 'A14')
  asRole('admin', `UPDATE public.stock_racks SET name='B14', area_id=(SELECT id FROM public.stock_areas WHERE name='B') WHERE name='A14';
    UPDATE public.stock_areas SET name='NORTE' WHERE name='A'`)
  await signInAs(context, 'admin')
  await page.goto('/movimientos')
  await filters(page).getByLabel('Área').selectOption('A')
  await page.waitForURL(/area=A/)
  await expect(rows(page)).toHaveText([/Entrada.*A14 \(A\)/])
  const csv = (area: string) => page.request.get('/movimientos/csv?area=' + area).then(response => response.text())
  expect(await csv('A')).toContain('A14 (A)')
  expect(await csv('B')).not.toContain('Entrada')
})

test('the hands summary counts more than 1,000 held pieces', async ({ page, context }) => {
  asRole('editor', `DO $$ DECLARE ids bigint[]; BEGIN
    FOR i IN 1..1001 LOOP
      PERFORM public.register_stock_piece('${PRODUCT.id}', 'A14', gen_random_uuid(), gen_random_uuid());
    END LOOP;
    FOR i IN 1..6 LOOP
      ids := ARRAY(SELECT id FROM public.stock_pieces WHERE status='in_rack' ORDER BY id LIMIT 200);
      PERFORM public.pick_up_stock_pieces(ids, gen_random_uuid());
    END LOOP;
  END $$`)
  await signInAs(context, 'admin')
  await page.goto('/movimientos')
  await expect(hands(page)).toContainText('1001 piezas')
})

import { expect, test, type Page } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { PRODUCT, asRole, printLabels, resetRacks, sql } from '../api/fixtures.ts'
import { chooseRack, signInAs } from './helpers.ts'

const no = (id: number) => `No. ${formatPieceNumber(id)}`
const putIn = (ids: number[], rack = 'A14') =>
  ids.forEach((id) => asRole('admin', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`))
const holdAs = (role: 'editor' | 'admin', ids: number[]) =>
  asRole(role, `SELECT public.pick_up_stock_pieces(ARRAY[${ids.join(',')}]::bigint[], gen_random_uuid())`)
const states = () =>
  sql(`SELECT string_agg(concat_ws('@', status, ubicacion, holder), ',' ORDER BY id) FROM public.stock_pieces`)
const history = (id: number) =>
  sql(`SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = ${id}`)

const hand = (page: Page) => page.getByRole('region', { name: /^En mano/ })
const scans = (page: Page) => page.getByRole('list', { name: 'Escaneos' }).getByRole('listitem')
const pill = (page: Page) => page.getByRole('banner').getByRole('link', { name: /^En mano/ })
const dialog = (page: Page) => page.getByRole('dialog')
const notice = (page: Page) => page.getByRole('status').filter({ hasText: /Dejaste|Regresaste|Levantaste/ })
const type = async (page: Page, id: number) => {
  const typed = page.locator('form').filter({ has: page.getByLabel('Número de la etiqueta') })
  await typed.getByLabel('Número de la etiqueta').fill(String(id))
  await typed.getByRole('button', { name: 'Agregar' }).click()
}
const openRack = (page: Page, rack: string) =>
  page.getByRole('button', { name: `Ver lo que hay en ${rack}`, exact: true }).click()

async function openMover(page: Page) {
  await page.goto('/racks')
  await page.getByRole('link', { name: 'Levantar piezas' }).click()
  await expect(page).toHaveURL(/\/racks\?modo=mover$/)
}

test.beforeEach(resetRacks)
test.afterAll(resetRacks)

test('pieces picked up by scanning leave their rack, and are put down from the map', async ({ page, context }) => {
  const ids = printLabels(2)
  putIn(ids)
  await signInAs(context, 'editor')
  await openMover(page)
  await expect(hand(page)).toHaveCount(0)
  await expect(page.getByText('No tienes piezas en mano.')).toBeVisible()

  await type(page, ids[0])
  await type(page, ids[1])
  await expect(scans(page)).toHaveText([
    `✓ ${PRODUCT.code} ${no(ids[1])} levantada de A14`,
    `✓ ${PRODUCT.code} ${no(ids[0])} levantada de A14`,
  ])
  await expect(hand(page).getByRole('heading')).toHaveText('En mano: 2 piezas')
  await expect(hand(page).getByRole('listitem')).toHaveText([
    new RegExp(`${PRODUCT.code} ${no(ids[0])}.*de A14`),
    new RegExp(`${PRODUCT.code} ${no(ids[1])}.*de A14`),
  ])
  await expect(pill(page)).toHaveText('En mano: 2')
  expect(states()).toBe('in_hand@editor@example.test,in_hand@editor@example.test')

  await openRack(page, 'B35')
  await dialog(page).getByRole('button', { name: 'Dejar 2 piezas aquí' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(notice(page)).toHaveText('Dejaste 2 piezas en B35')
  await expect(hand(page)).toHaveCount(0)
  await expect(pill(page)).toHaveCount(0)
  expect(states()).toBe('in_rack@B35,in_rack@B35')
  expect(history(ids[0])).toBe('printed,scanned_in,picked_up,put_down')
})

test('a whole rack from its window, and some pieces back where they came from', async ({ page, context }) => {
  const ids = printLabels(3)
  putIn(ids)
  await signInAs(context, 'editor')
  await openMover(page)
  await openRack(page, 'A14')
  await expect(dialog(page).getByRole('button', { name: 'Levantar' })).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Todas (3)' }).click()
  await expect(dialog(page).getByRole('button', { name: no(ids[0]) })).toHaveAttribute('aria-pressed', 'true')
  await dialog(page).getByRole('button', { name: no(ids[1]) }).click()
  await dialog(page).getByRole('button', { name: 'Levantar 2 piezas' }).click()
  await expect(notice(page)).toHaveText('Levantaste 2 piezas de A14')
  await expect(hand(page).getByRole('heading')).toHaveText('En mano: 2 piezas')
  expect(states()).toBe('in_hand@editor@example.test,in_rack@A14,in_hand@editor@example.test')
  expect(sql(`SELECT bool_and(sin_escaneo) FROM public.stock_piece_events WHERE action = 'picked_up'`)).toBe('t')

  await hand(page).getByRole('checkbox', { name: new RegExp(no(ids[2])) }).uncheck()
  await hand(page).getByRole('button', { name: 'Regresarlas a su rack' }).click()
  await expect(notice(page)).toHaveText('Regresaste 1 pieza a su rack (A14)')
  await expect(hand(page).getByRole('heading')).toHaveText('En mano: 1 pieza')
  expect(states()).toBe('in_rack@A14,in_rack@A14,in_hand@editor@example.test')
})

test('a piece somebody else took while the window was open is reported, not taken', async ({ page, context }) => {
  const ids = printLabels(2)
  putIn(ids)
  await signInAs(context, 'editor')
  await openMover(page)
  await openRack(page, 'A14')
  await dialog(page).getByRole('button', { name: 'Todas (2)' }).click()
  holdAs('admin', [ids[0]])
  await dialog(page).getByRole('button', { name: 'Levantar 2 piezas' }).click()
  await expect(page.getByRole('region', { name: 'Mover' }).getByRole('alert')).toContainText(`${no(ids[0])} ya no estaba en el rack: la tiene admin@example.test`)
  expect(states()).toBe('in_hand@admin@example.test,in_hand@editor@example.test')
})

test('pieces pass from hand to hand, and Entrada receives straight from a hand', async ({ page, context }) => {
  const ids = printLabels(2)
  putIn(ids)
  holdAs('editor', ids)
  await signInAs(context, 'admin')
  await openMover(page)
  await type(page, ids[0])
  await expect(scans(page)).toHaveText([`✓ ${PRODUCT.code} ${no(ids[0])} tomada de editor@example.test`])
  await expect(hand(page).getByRole('listitem')).toHaveText([new RegExp(`${no(ids[0])}.*de editor@example.test`)])

  await page.goto('/racks')
  await chooseRack(page, 'B35')
  await type(page, ids[1])
  await expect(page.getByText(`✓ ${PRODUCT.code} ${no(ids[1])} dejada en B35`)).toBeVisible()
  expect(states()).toBe('in_hand@admin@example.test,in_rack@B35')
  expect(sql(`SELECT mano_antes FROM public.stock_piece_events WHERE piece_id = ${ids[1]} AND action = 'put_down'`))
    .toBe('editor@example.test')
})

test('Salida takes a piece out of a hand', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn([id])
  holdAs('editor', [id])
  await signInAs(context, 'editor')
  await page.goto('/racks?modo=salida')
  await type(page, id)
  await expect(page.getByRole('list', { name: 'Etiquetas escaneadas' })).toContainText('En mano de editor@example.test')
  await page.getByRole('button', { name: 'Salida (1)' }).click()
  await page.getByRole('radio', { name: 'Vendida' }).check()
  await page.getByRole('button', { name: 'Confirmar salida' }).click()
  await expect(page.getByText('Salida registrada: 1 pieza por venta')).toBeVisible()
  expect(states()).toBe('sold')
})

test('what cannot be picked up says why, and stays where it is', async ({ page, context }) => {
  const [printed, sold] = printLabels(2)
  putIn([sold])
  asRole('admin', `SELECT public.scan_stock_pieces_out(ARRAY[${sold}]::bigint[], 'sold', gen_random_uuid())`)
  await signInAs(context, 'editor')
  await openMover(page)
  await type(page, printed)
  await type(page, sold)
  await type(page, 999999)
  await expect(scans(page)).toHaveText([
    `⚠ La etiqueta ${no(999999)} no existe`,
    `⚠ ${no(sold)} ya salió del stock`,
    `⚠ ${no(printed)} todavía no está en un rack: regístrala en Entrada`,
  ])
  expect(states()).toBe('printed,sold')
  await expect(hand(page)).toHaveCount(0)
})

test('who cannot scan has no Mover tab', async ({ page, context }) => {
  await signInAs(context, 'super_admin')
  await page.goto('/racks')
  await expect(page.getByRole('navigation', { name: 'Modo' }).getByRole('link')).toHaveText(['Escanear'])
  await signInAs(context, 'viewer')
  await page.goto('/racks?modo=mover')
  await expect(page.getByRole('navigation', { name: 'Modo' })).toHaveCount(0)
})

test('a piece in a hand shows where it is in Inventario, Etiquetas and its own page', async ({ page, context }) => {
  const [inRack, held] = printLabels(2)
  putIn([inRack, held])
  holdAs('editor', [held, inRack])
  // Whoever receives scans it in from somebody else's hand.
  asRole('admin', `SELECT public.scan_stock_piece_in(${inRack}, 'B35', gen_random_uuid())`)
  await signInAs(context, 'editor')

  await page.goto('/lista-inventario')
  await expect(page.getByRole('tabpanel').locator('dl > div').filter({ hasText: 'En racks' })).toHaveText('En racks1')
  await expect(page.getByRole('tabpanel').locator('dl > div').filter({ hasText: 'En mano' })).toHaveText('En mano1')
  await expect(page.getByRole('row', { name: new RegExp(PRODUCT.code) })).toHaveText([
    new RegExp(`${PRODUCT.code}\\s*B35\\s*1`),
    new RegExp(`${PRODUCT.code}\\s*En mano de editor@example.test\\s*1`),
  ])

  await page.goto('/etiquetas')
  const used = page.getByRole('region', { name: 'Asignadas' })
  await expect(used.getByRole('heading', { level: 3 })).toHaveText(/^Asignadas\s*2$/)
  await expect(used.getByRole('button', { name: `${no(held)}, en la mano de editor@example.test` })).toBeVisible()
  await used.getByRole('button', { name: new RegExp(`^${no(held)}`) }).click()
  await expect(page.getByRole('dialog')).toContainText('En mano de editor@example.test')

  await page.goto(`/p/${held}`)
  await expect(page.getByText('En mano de editor@example.test').first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Historial' }).getByRole('listitem').first()).toContainText('Levantada de A14')
  await page.goto(`/p/${inRack}`)
  await expect(page.getByRole('region', { name: 'Historial' }).getByRole('listitem').first())
    .toContainText('Dejada en B35, de la mano de editor@example.test')
})

test('a piece in a hand can have its product corrected', async ({ page, context }) => {
  const [held] = printLabels(1)
  putIn([held])
  holdAs('editor', [held])
  await signInAs(context, 'editor')
  await page.goto(`/p/${held}`)
  await expect(page.getByRole('button', { name: 'Corregir producto' })).toBeVisible()
})

test('a stale rack window skips pieces moved elsewhere while picking up the rest', async ({ page, context }) => {
  const ids = printLabels(2)
  putIn(ids)
  await signInAs(context, 'editor')
  await openMover(page)
  await openRack(page, 'A14')
  await dialog(page).getByRole('button', { name: 'Todas (2)' }).click()
  asRole('admin', `SELECT public.scan_stock_piece_in(${ids[0]}, 'B35', gen_random_uuid(), 'move')`)
  await dialog(page).getByRole('button', { name: 'Levantar 2 piezas' }).click()
  await expect(notice(page)).toHaveText('Levantaste 1 pieza de A14')
  await expect(page.getByRole('region', { name: 'Mover' }).getByRole('alert')).toContainText('está en B35')
  expect(states()).toBe('in_rack@B35,in_hand@editor@example.test')
  expect(history(ids[0])).toBe('printed,scanned_in,moved')
})

test('a shared browser changing accounts cannot claim an automatic pickup retry', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn([id])
  await signInAs(context, 'editor')
  await openMover(page)
  await page.route('**/api/pieces/pick-up', (route) => route.abort(), { times: 1 })
  await type(page, id)
  await expect(scans(page)).toContainText([/se reintentará solo/])
  await signInAs(context, 'admin')
  await expect(scans(page)).toContainText([/Cambió la sesión/])
  expect(states()).toBe('in_rack@A14')
  await signInAs(context, 'editor')
  await page.reload()
  await expect(hand(page)).toContainText(no(id))
  expect(states()).toBe('in_hand@editor@example.test')
  expect(history(id)).toBe('printed,scanned_in,picked_up')
})

test('a lost put-down answer survives reload with the original pieces and rack', async ({ page, context }) => {
  const ids = printLabels(2)
  putIn(ids)
  holdAs('editor', ids)
  await signInAs(context, 'editor')
  await openMover(page)
  await hand(page).getByRole('checkbox').last().uncheck()
  const submissions: unknown[] = []
  await page.route('**/api/pieces/put-down', async route => {
    submissions.push(route.request().postDataJSON())
    if (submissions.length === 1) {
      await route.fetch()
      await route.abort()
    } else await route.continue()
  })
  await openRack(page, 'A14')
  await dialog(page).getByRole('button', { name: 'Dejar 1 pieza aquí' }).click()
  await expect(page.getByText('Sin conexión')).toBeVisible()
  await expect(hand(page).getByRole('checkbox').last()).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Ver lo que hay en B35' })).toHaveCount(0)
  page.once('dialog', d => d.accept())
  await page.reload()
  await page.getByRole('button', { name: 'Reintentar movimiento' }).click()
  await expect(notice(page)).toHaveText('Dejaste 1 pieza en A14')
  expect(submissions).toHaveLength(2)
  expect(submissions[1]).toEqual(submissions[0])
  expect(states()).toBe('in_rack@A14,in_hand@editor@example.test')
})

test('201 rack labels and 501 held pieces stay visible, with at most 200 selected', async ({ page, context }) => {
  asRole('editor', `DO $$ DECLARE ids bigint[]; BEGIN
    FOR i IN 1..702 LOOP
      PERFORM public.register_stock_piece('${PRODUCT.id}', 'A14', gen_random_uuid(), gen_random_uuid());
    END LOOP;
    FOR i IN 1..3 LOOP
      ids := ARRAY(SELECT id FROM public.stock_pieces WHERE status='in_rack' ORDER BY id LIMIT CASE i WHEN 3 THEN 101 ELSE 200 END);
      PERFORM public.pick_up_stock_pieces(ids, gen_random_uuid());
    END LOOP;
  END $$`)
  await signInAs(context, 'editor')
  await openMover(page)
  await expect(hand(page).getByRole('listitem')).toHaveCount(501)
  await expect(hand(page).locator('input:checked')).toHaveCount(200)
  await expect(hand(page).getByRole('checkbox').last()).toBeDisabled()
  await openRack(page, 'A14')
  await dialog(page).getByRole('button', { name: 'Primeras 200' }).click()
  await expect(dialog(page).getByText('Elegiste 200 de 201.', { exact: false })).toBeVisible()
  await expect(dialog(page).getByRole('button', { name: 'Levantar 200 piezas' })).toBeEnabled()
  await expect(dialog(page).getByRole('button', { name: 'Dejar 200 piezas aquí' })).toBeEnabled()
})

test('returning pieces reports separate totals for their actual destinations', async ({ page, context }) => {
  const ids = printLabels(3)
  putIn(ids.slice(0, 2))
  putIn(ids.slice(2), 'B35')
  holdAs('editor', ids)
  await signInAs(context, 'editor')
  await openMover(page)
  await hand(page).getByRole('button', { name: 'Regresarlas a su rack' }).click()
  await expect(notice(page)).toHaveText('Regresaste 2 piezas a su rack (A14). Regresaste 1 pieza a su rack (B35)')
  expect(states()).toBe('in_rack@A14,in_rack@A14,in_rack@B35')
})

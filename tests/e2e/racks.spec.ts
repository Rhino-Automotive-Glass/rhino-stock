import { expect, test, type Page } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { asRole, printLabels, resetRacks, sql } from '../api/fixtures.ts'
import { chooseRack, signInAs } from './helpers.ts'

const area = (page: Page, name: string) => page.getByRole('region', { name: `Área ${name}`, exact: true })
const racks = (page: Page, name: string) => area(page, name).getByRole('listitem')
const alert = (page: Page) => page.getByRole('alertdialog')
const putIn = (id: number, rack: string) =>
  asRole('editor', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`)

async function addRacks(page: Page, to: string, names: string) {
  await area(page, to).getByLabel('Agregar racks').fill(names)
  await area(page, to).getByRole('button', { name: 'Agregar', exact: true }).click()
}
const edit = (page: Page, rack: string) => page.getByRole('button', { name: `Editar rack ${rack}`, exact: true }).click()

test.beforeEach(resetRacks)
test.afterAll(resetRacks)

test('an admin adds an area with several racks, and adds pieces to them from the same map', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await page.goto('/')
  await page.waitForURL('/racks')
  await expect(racks(page, 'A')).toHaveText([/^A 14/, /^A14/])

  await page.getByLabel('Área nueva').fill('patio')
  await page.getByRole('button', { name: 'Agregar área' }).click()
  await expect(area(page, 'PATIO')).toContainText('Todavía no tiene racks')
  await expect(page.getByLabel('Área nueva')).toHaveValue('')
  await addRacks(page, 'PATIO', 'p10, p2,P1')
  await expect(racks(page, 'PATIO')).toHaveText([/^P1Vacío/, /^P2Vacío/, /^P10Vacío/])
  await expect(area(page, 'PATIO').getByLabel('Agregar racks')).toHaveValue('')

  await chooseRack(page, 'P10')
  await expect(page.getByText('Rack: P10')).toBeVisible()
})

test('a name that is taken is refused, with where it is, and nothing is added', async ({ page, context }) => {
  await signInAs(context, 'super_admin')
  await page.goto('/racks')
  await addRacks(page, 'B', 'B36, a14')
  await expect(area(page, 'B').getByRole('alert')).toHaveText('Ya existen: A14 (área A). No se agregó ninguno.')
  await expect(area(page, 'B').getByLabel('Agregar racks')).toHaveValue('B36, a14')
  await expect(racks(page, 'B')).toHaveCount(2)
  await addRacks(page, 'B', 'x'.repeat(41))
  await expect(area(page, 'B').getByRole('alert')).toHaveText('Cada nombre puede tener hasta 40 caracteres')
  await page.getByLabel('Área nueva').fill(' a ')
  await page.getByRole('button', { name: 'Agregar área' }).click()
  await expect(page.getByText('El área A ya existe')).toBeVisible()
})

test('changing a rack takes its pieces along', async ({ page, context }) => {
  const [first, second] = printLabels(2)
  putIn(first, 'B35')
  putIn(second, 'B35')
  await signInAs(context, 'admin')
  await page.goto('/racks')
  await expect(racks(page, 'B')).toHaveText([/^B 35Vacío/, /^B357 piezas2 con QR5 del conteo manual/])

  await edit(page, 'B35')
  await page.getByLabel('Nombre del rack').fill('a-01')
  await page.getByLabel('Área', { exact: true }).selectOption('A')
  await expect(page.getByRole('button', { name: 'Eliminar rack' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(racks(page, 'A')).toHaveText([/^A 14/, /^A-017 piezas2 con QR5 del conteo manual/, /^A14/])
  await expect(racks(page, 'B')).toHaveText([/^B 35/])
  expect(sql('SELECT string_agg(ubicacion, $$,$$) FROM public.stock_pieces')).toBe('A-01,A-01')
  expect(sql('SELECT ubicacion FROM public.product_stock')).toBe('A-01')

  await edit(page, 'A-01')
  await page.getByLabel('Nombre del rack').fill('a14')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('El rack A14 ya existe')).toBeVisible()
  await page.getByRole('button', { name: 'Cancelar' }).click()
  await expect(page.getByText('El rack A14 ya existe')).toHaveCount(0)
})

test('each rack draws its pieces, and a product can be found across racks', async ({ page, context }) => {
  const [first, second, third] = printLabels(3)
  putIn(first, 'A14')
  putIn(second, 'A14')
  putIn(third, 'B35')
  await signInAs(context, 'admin')
  await page.goto('/racks')

  await expect(page.getByText('8 piezas en 4 racks de 2 áreas.')).toBeVisible()
  await expect(area(page, 'A').getByText('2 piezas en 2 racks')).toBeVisible()
  await expect(area(page, 'B').getByText('6 piezas en 2 racks')).toBeVisible()
  const drawing = (rack: string) => page.getByRole('img', { name: new RegExp(`^${rack}:`) })
  await expect(drawing('A14')).toHaveAccessibleName('A14: 2 piezas con QR')
  await expect(drawing('A14').locator('[data-pane="qr"]')).toHaveCount(2)
  await expect(drawing('B35')).toHaveAccessibleName('B35: 6 piezas: 1 con QR y 5 del conteo manual')
  await expect(drawing('B35').locator('[data-pane="qr"]')).toHaveCount(1)
  await expect(drawing('B35').locator('[data-pane="counted"]')).toHaveCount(5)
  await expect(drawing('B 35').locator('[data-pane]')).toHaveCount(0)
  await expect(racks(page, 'B').nth(1)).toContainText('RS00170GT5')
  await expect(racks(page, 'B').nth(1)).toContainText('RQ00003GT1')

  const search = page.getByRole('searchbox', { name: 'Buscar rack, área o producto' })
  await expect(page.getByRole('searchbox')).toHaveCount(1)
  await search.fill(' rq 00003')
  await expect(page.getByRole('status')).toHaveText('3 piezas en 2 racks: A14 (2), B35 (1)')
  await expect(page.locator('[data-pane][data-found]')).toHaveCount(3)
  await expect(racks(page, 'A')).toHaveCount(1)
  await expect(racks(page, 'B')).toHaveCount(1)
  await search.fill('rs00170gt')
  await expect(page.getByRole('status')).toHaveText('5 piezas en 1 rack: B35 (5)')
  await expect(drawing('B35').locator('[data-pane="counted"][data-found]')).toHaveCount(5)
  await expect(area(page, 'A')).toHaveCount(0)
  await search.fill('A14')
  await expect(racks(page, 'A')).toHaveCount(1)
  await expect(area(page, 'B')).toHaveCount(0)
  await expect(page.locator('[data-pane][data-found]')).toHaveCount(0)
  await search.fill('zz')
  await expect(page.getByRole('status')).toHaveText('No hay racks, áreas o productos que coincidan. Prueba otra búsqueda.')
  await expect(page.locator('[data-pane][data-found]')).toHaveCount(0)
  await search.fill('')
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('a full rack draws up to 100 pieces, and counted units outside the list are named', async ({ page, context }) => {
  sql(`UPDATE public.product_stock SET unidades = 150`)
  await signInAs(context, 'admin')
  await page.goto('/racks')
  const drawing = page.getByRole('img', { name: /^B35:/ })
  await expect(drawing.locator('[data-pane]')).toHaveCount(100)
  await expect(drawing).toContainText('+50')

  sql(`UPDATE public.product_stock SET ubicacion = 'piso', unidades = 5`)
  await page.reload()
  await expect(page.getByText('5 piezas del conteo manual están en lugares que no son racks de la lista: PISO (5).')).toBeVisible()
  await expect(page.getByText('0 piezas en 4 racks de 2 áreas.')).toBeVisible()
})

test('only what is empty can be deleted', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'admin')
  await page.goto('/racks')
  page.on('dialog', (question) => question.accept())

  await area(page, 'A').getByRole('button', { name: 'Cambiar nombre del área A' }).click()
  await expect(page.getByRole('button', { name: 'Eliminar área' })).toHaveCount(0)
  await page.getByLabel('Nombre del área', { exact: true }).fill('norte')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(racks(page, 'NORTE')).toHaveCount(2)

  // Somebody puts a piece in it while this page is open.
  await edit(page, 'A14')
  putIn(id, 'A14')
  await page.getByRole('button', { name: 'Eliminar rack' }).click()
  await expect(page.getByText('Ese rack tiene piezas. Sácalas o muévelas primero.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancelar' }).click()

  sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
  await page.reload()
  for (const rack of ['A14', 'A 14']) {
    await edit(page, rack)
    await page.getByRole('button', { name: 'Eliminar rack' }).click()
    await expect(page.getByRole('button', { name: `Editar rack ${rack}`, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Eliminar rack' })).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Cambiar nombre del área NORTE' }).click()
  await page.getByRole('button', { name: 'Eliminar área' }).click()
  await expect(area(page, 'NORTE')).toHaveCount(0)
  expect(sql('SELECT string_agg(name, $$,$$) FROM public.stock_areas')).toBe('B')
})

test('only people who manage racks change them; QA and viewers do not get the section', async ({ page, context }) => {
  for (const role of ['quality_assurance', 'viewer'] as const) {
    await signInAs(context, role)
    await page.goto('/racks')
    await expect(page.getByText('Tu cuenta no puede registrar piezas.')).toBeVisible()
    await expect(page.getByRole('main').getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Racks' })).toHaveCount(0)
  }
  await signInAs(context, 'editor')
  await page.goto('/racks')
  await expect(racks(page, 'A')).toHaveCount(2)
  await expect(page.getByRole('button', { name: /^Editar rack/ })).toHaveCount(0)
  await expect(page.getByLabel('Agregar racks')).toHaveCount(0)
})

test('racks are chosen from the list only: there is nothing to type', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/racks')
  await expect(page.getByRole('region', { name: /^Área/ })).toHaveCount(2)
  await expect(racks(page, 'A')).toHaveText([/^A 14Vacío/, /^A14Vacío/])
  await expect(page.getByRole('textbox')).toHaveCount(0)

  sql('TRUNCATE public.stock_pieces, public.stock_piece_events, public.stock_racks, public.stock_areas')
  await page.reload()
  await expect(page.getByText('Todavía no hay racks. Pide a un administrador que los agregue.')).toBeVisible()
  await signInAs(context, 'admin')
  await page.reload()
  await expect(page.getByLabel('Área nueva')).toBeVisible()
})

test('a rack that changes while somebody scans into it: the scan is not saved, and they are told', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/racks')
  await chooseRack(page, 'A14')
  asRole('admin', `UPDATE public.stock_racks SET name = 'A15' WHERE name = 'A14'`)
  const scan = async () => {
    await page.getByLabel('Número de la etiqueta').fill(String(id))
    await page.getByRole('button', { name: 'Agregar' }).click()
    await alert(page).getByRole('button', { name: 'Sí', exact: true }).click()
  }
  await scan()
  await expect(alert(page)).toContainText(`No. ${formatPieceNumber(id)} no se guardó: ese rack ya no está en la lista`)
  await alert(page).getByRole('button', { name: 'Entendido' }).click()
  await expect(page.getByText('0 piezas guardadas')).toBeVisible()
  expect(sql(`SELECT status FROM public.stock_pieces WHERE id = ${id}`)).toBe('printed')

  // The list is read again, so the new name is there without reloading.
  await page.getByRole('button', { name: 'Cambiar', exact: true }).click()
  await chooseRack(page, 'A15')
  await scan()
  await expect(page.getByText('1 pieza guardada')).toBeVisible()
  expect(sql(`SELECT ubicacion FROM public.stock_pieces WHERE id = ${id}`)).toBe('A15')
})

test('if the racks cannot be read, it says so instead of showing none', async ({ page, context }) => {
  sql('REVOKE SELECT ON public.stock_racks FROM authenticated')
  try {
    await signInAs(context, 'admin')
    for (const path of ['/racks', '/']) {
      await page.goto(path)
      await expect(page.getByText('No se pudieron cargar los racks. Recarga la página.')).toBeVisible()
    }
  } finally {
    sql('GRANT SELECT ON public.stock_racks TO authenticated')
  }
})

test('filter racks by name without losing the rest of the warehouse', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/racks')
  const search = page.getByRole('searchbox', { name: 'Buscar rack, área o producto' })
  await search.fill('A14')
  await expect(racks(page, 'A')).toHaveCount(1)
  await expect(area(page, 'B')).toHaveCount(0)
  await search.fill('B')
  await expect(area(page, 'A')).toHaveCount(0)
  await expect(racks(page, 'B')).toHaveCount(2)
  await search.fill('no-such-rack')
  await expect(page.getByText('No hay racks, áreas o productos que coincidan.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Limpiar', exact: true }).click()
  await expect(racks(page, 'A')).toHaveCount(2)
  await expect(racks(page, 'B')).toHaveCount(2)
})

import { expect, test, type Page } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { PRODUCT, asRole, printLabels, resetRacks, sql } from '../api/session.ts'
import { chooseRack, rackButton, rackPicker, signInAs, stubProductSearch } from './helpers.ts'

const bar = (page: Page) => page.getByRole('navigation', { name: 'Principal' })
const dialog = (page: Page) => page.getByRole('dialog')
const no = (id: number) => `No. ${formatPieceNumber(id)}`
const putIn = (id: number, rack: string) =>
  asRole('editor', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`)

test.beforeEach(async ({ page }) => {
  resetRacks()
  await page.addInitScript(() => { window.print = () => {} })
})
test.afterAll(resetRacks)

const area = (page: Page, name: string) => page.getByRole('region', { name: `Área ${name}`, exact: true })
const rack = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('button', { name: `Ver lo que hay en ${name}`, exact: true }) })

test('Registrar is part of Racks, and old links land in it', async ({ page, context }) => {
  await signInAs(context, 'super_admin')
  await page.goto('/')
  await page.waitForURL('/racks')
  await expect(bar(page).getByRole('link')).toHaveText(['Racks', 'Etiquetas QR', 'Inventario', 'Movimientos'])
  await expect(bar(page).locator('[aria-current="page"]')).toHaveText(['Racks'])
  await expect(page.getByRole('heading', { name: 'Racks', level: 2 })).toBeVisible()
  await expect(page.getByText('Bienvenido')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Entrada' })).toHaveAttribute('aria-current', 'page')
  // Who manages racks changes them on the same map.
  await expect(area(page, 'A').getByRole('button', { name: 'Cambiar nombre del área A' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Agregar área' })).toBeVisible()

  for (const [from, to] of [
    ['/?rack=A14', '/racks?rack=A14'],
    ['/escanear', '/racks'],
    ['/?modo=salida', '/racks?modo=salida'],
    ['/escanear?modo=salida', '/racks?modo=salida'],
  ]) {
    await page.goto(from)
    await page.waitForURL(to)
  }
  await expect(page.getByRole('link', { name: 'Salida' })).toHaveAttribute('aria-current', 'page')
  await page.goto('/racks?rack=A14')
  await expect(page.getByText('Rack: A14', { exact: true })).toBeVisible()
})

test('an editor adds from the racks map, without the tools that change racks', async ({ page, context }) => {
  const [first, second, third] = printLabels(3)
  putIn(second, 'A14')
  putIn(first, 'A14')
  putIn(third, 'B35')
  await signInAs(context, 'editor')
  await page.goto('/racks')
  await expect(bar(page).getByRole('link')).toHaveText(['Racks', 'Etiquetas QR', 'Inventario'])
  await expect(page.getByText('Bienvenido')).toBeVisible()

  await expect(area(page, 'A').getByRole('listitem')).toHaveText([/^A 14Vacío/, /^A142 piezas/])
  // Labelled pieces only: the manual count is blind for those who cannot confirm it.
  await expect(rack(page, 'B35')).toContainText('1 pieza')
  await expect(page.getByRole('list', { name: 'Cómo leer los racks' })).not.toContainText('Conteo manual')
  await expect(page.getByRole('button', { name: /^Editar rack/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Cambiar nombre del área/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Agregar área' })).toHaveCount(0)
  await expect(page.getByRole('textbox')).toHaveCount(0)

  await rackPicker(page).fill('rq0000')
  await expect(page.getByRole('status')).toContainText('A14')
  await rackPicker(page).fill('')

  await rackButton(page, 'A14').click()
  await expect(dialog(page).getByRole('heading', { name: 'Rack A14' })).toBeVisible()
  await expect(dialog(page)).toContainText('Área A')
  await expect(dialog(page)).toContainText(`${PRODUCT.code}2 piezas`)
  await expect(dialog(page).getByRole('link')).toHaveText([no(first), no(second)])
  await expect(dialog(page).getByRole('link', { name: no(first) })).toHaveAttribute('href', `/p/${first}`)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByText(/^Rack: /)).toHaveCount(0)

  // The manual count is there, without the number somebody else counted.
  await rackButton(page, 'B35').click()
  await expect(dialog(page)).toContainText('RS00170GT')
  await expect(dialog(page)).toContainText('En el conteo manual')
  await expect(dialog(page)).not.toContainText('del conteo manual')
  await expect(dialog(page).getByRole('button', { name: 'Agregar piezas a B35' })).toBeFocused()
  await dialog(page).getByRole('button', { name: 'Agregar piezas a B35' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByText('Rack: B35', { exact: true })).toBeVisible()
  await expect(rackPicker(page)).toHaveCount(0)

  await page.getByRole('button', { name: 'Ver lo que hay en B35' }).click()
  await expect(dialog(page).getByRole('link')).toHaveText([no(third)])
  await expect(dialog(page).getByRole('button', { name: /^Agregar piezas a/ })).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Cerrar' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Cambiar', exact: true }).click()
  await expect(rackPicker(page)).toBeVisible()
})

test('a new piece: pick the product, its label is printed and it is already in the rack', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await stubProductSearch(page)
  await page.goto('/racks')
  await expect(page.getByLabel('Producto', { exact: true })).toHaveCount(0)
  await chooseRack(page, 'A14')

  const register = page.getByRole('button', { name: 'Registrar e imprimir etiqueta' })
  await expect(register).toBeDisabled()
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await register.click()
  await page.waitForURL(/\/etiquetas\/imprimir\?pieza=\d+&rack=A14$/)

  const id = Number(sql('SELECT id FROM public.stock_pieces'))
  expect(sql(`SELECT concat_ws('@', status, ubicacion) FROM public.stock_pieces`)).toBe('in_rack@A14')
  await expect(page.getByTestId('label')).toHaveCount(1)
  await expect(page.getByTestId('label')).toContainText(no(id))
  await page.getByRole('link', { name: 'Volver al rack A14' }).click()
  await page.waitForURL('/racks?rack=A14')
  await expect(page.getByText('Rack: A14', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Producto')).toHaveValue('')
})

test('a rack deleted while registering: nothing is printed, and it says so', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await stubProductSearch(page)
  await page.goto('/racks?rack=A14')
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  sql(`DELETE FROM public.stock_racks WHERE name = 'A14'`)
  await page.getByRole('button', { name: 'Registrar e imprimir etiqueta' }).click()
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('El rack A14 no está en la lista')
  expect(sql('SELECT count(*) FROM public.stock_pieces')).toBe('0')
})

test('only people who scan or manage racks get Racks; an unknown rack in the address is ignored', async ({ page, context }) => {
  for (const role of ['quality_assurance', 'viewer'] as const) {
    await signInAs(context, role)
    await page.goto('/')
    await page.waitForURL('/lista-inventario')
    await page.goto('/racks')
    await expect(page.getByText('Tu cuenta no puede registrar piezas.')).toBeVisible()
    await expect(page.getByRole('main').getByRole('button')).toHaveCount(0)
    await expect(bar(page).getByRole('link', { name: 'Racks' })).toHaveCount(0)
  }
  await signInAs(context, 'editor')
  await page.goto('/racks?rack=Z9')
  await expect(rackPicker(page)).toBeVisible()
  await page.goto('/racks?modo=salida')
  await expect(page.getByRole('link', { name: 'Salida' })).toHaveAttribute('aria-current', 'page')
})

test('whoever confirms the manual count sees its numbers on the map, and adds from it', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn(id, 'A14')
  await signInAs(context, 'admin')
  await page.goto('/racks')
  await expect(rack(page, 'B35')).toContainText('5 piezas')

  await rackButton(page, 'B35').click()
  await expect(dialog(page)).toContainText('5 del conteo manual')
  await page.keyboard.press('Escape')

  await rackButton(page, 'A14').click()
  await expect(dialog(page).getByRole('link', { name: no(id) })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Agregar piezas a A14' }).click()
  await expect(page.getByText('Rack: A14', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/racks$/)
})

test('Inventario calls it Producto, and the location is a rack of the list or another place', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await page.goto('/lista-inventario')
  await expect(page.getByRole('columnheader', { name: 'Producto' })).toBeVisible()
  const place = page.getByLabel('Ubicación', { exact: true })
  const save = page.getByRole('button', { name: 'Guardar Cambios' })
  const open = () => page.getByRole('button', { name: 'Edit item' }).first().click()

  await open()
  await expect(page.getByLabel('Producto')).toHaveValue('RS00170GT')
  await expect(place).toHaveValue('B35') // typed "b35", which is that rack
  await expect(place.locator('optgroup')).toHaveText([/A 14\s*A14/, /B 35\s*B35/])
  await save.click()
  await expect(place, 'the window closes once saved').toHaveCount(0)
  expect(sql('SELECT ubicacion FROM public.product_stock'), 'saved without changing the place').toBe('b35')

  await open()
  await place.selectOption('A14')
  await save.click()
  await expect(place, 'the window closes once saved').toHaveCount(0)
  expect(sql('SELECT ubicacion FROM public.product_stock')).toBe('A14')

  await open()
  await place.selectOption({ label: 'Otro lugar…' })
  await page.getByLabel('Otro lugar').fill('piso 2')
  await save.click()
  await expect(place, 'the window closes once saved').toHaveCount(0)
  expect(sql('SELECT ubicacion FROM public.product_stock')).toBe('piso 2')

  await open()
  await expect(place.locator('option:checked')).toHaveText('Otro lugar…')
  await expect(page.getByLabel('Otro lugar')).toHaveValue('piso 2')
})

for (const width of [390, 1280]) {
  test(`Entrada, Mover and Salida fill the width, and the open one joins what is below it, ${width} px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 })
    await signInAs(context, 'editor')
    const modes = ['Entrada', 'Mover', 'Salida']
    for (const [path, open] of [
      ['/racks', 'Entrada'],
      ['/racks?modo=mover', 'Mover'],
      ['/racks?modo=salida', 'Salida'],
    ]) {
      await page.goto(path)
      const tabs = page.getByRole('navigation', { name: 'Modo' })
      const panel = page.getByRole('region', { name: open })
      await expect(panel).toBeVisible()
      const main = (await page.getByRole('main').boundingBox())!
      const content = await page.getByRole('main').evaluate((element) => {
        const style = getComputedStyle(element)
        return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      })
      const bar = (await tabs.boundingBox())!
      const below = (await panel.boundingBox())!
      expect(bar.width).toBeCloseTo(content, 0)
      expect(below.width).toBeCloseTo(bar.width, 0)
      expect(below.x).toBeCloseTo(bar.x, 0)
      expect(bar.x).toBeGreaterThan(main.x)
      expect(below.y).toBeCloseTo(bar.y + bar.height, 0)

      for (const mode of modes) {
        const tab = (await tabs.getByRole('link', { name: mode }).boundingBox())!
        expect(tab.width).toBeCloseTo(bar.width / 3, 0)
      }
      // The open tab has no line under it, so it opens into the panel; the others do.
      const bottom = (name: string) =>
        tabs.getByRole('link', { name }).evaluate((element) => getComputedStyle(element).borderBottomColor)
      const panelColor = await panel.evaluate((element) => getComputedStyle(element).borderLeftColor)
      expect(await bottom(open)).toBe('rgba(0, 0, 0, 0)')
      for (const closed of modes.filter((mode) => mode !== open)) expect(await bottom(closed)).toBe(panelColor)
    }
  })
}

test('a lost registration reply survives reload and a second identical piece still gets a new label', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await stubProductSearch(page)
  await page.goto('/racks?rack=A14')
  const submit = async () => {
    await page.getByLabel('Producto', { exact: true }).fill('RQ0000')
    await page.getByRole('option', { name: /RQ00003GT/ }).click()
    await page.getByRole('button', { name: 'Registrar e imprimir etiqueta' }).click()
  }
  await page.route('**/api/pieces/register', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  await submit()
  await expect(page.getByText(/Sin conexión/)).toBeVisible()
  const id = sql('SELECT id FROM public.stock_pieces')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Retomar impresión' })).toBeVisible()
  await submit()
  await page.waitForURL(`/etiquetas/imprimir?pieza=${id}&rack=A14`)
  await expect(page.getByTestId('label')).toHaveCount(1)
  expect(sql('SELECT count(*) FROM public.stock_pieces')).toBe('1')
  await page.getByRole('link', { name: 'Volver al rack A14' }).click()
  await expect(page.getByRole('button', { name: 'Retomar impresión' })).toHaveCount(0)
  await submit()
  await page.waitForURL(/\/etiquetas\/imprimir\?pieza=/)
  expect(sql('SELECT count(*) FROM public.stock_pieces')).toBe('2')
})

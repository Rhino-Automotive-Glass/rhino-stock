import { expect, test, type Page } from '@playwright/test'
import { PRODUCT, asRole, printLabels, sql } from '../api/session.ts'
import { signInAs, stubProductSearch } from './helpers.ts'

const bar = (page: Page) => page.getByRole('navigation', { name: 'Principal' })

test.beforeEach(async ({ page }) => {
  sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
  await page.addInitScript(() => { window.print = () => {} })
})

test('an editor goes back and forth between labels, registering and the stock list', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/')
  await expect(bar(page).getByRole('link')).toHaveText(['Registrar', 'Etiquetas QR', 'Escanear', 'Inventario'])

  for (const [name, path, heading] of [
    ['Etiquetas QR', '/etiquetas', 'Etiquetas QR'],
    ['Registrar', '/', 'Registro de Inventario'],
    ['Escanear', '/escanear', 'Escanear piezas'],
    ['Etiquetas QR', '/etiquetas', 'Etiquetas QR'],
    ['Inventario', '/lista-inventario', 'Lista de Inventario'],
    ['Registrar', '/', 'Registro de Inventario'],
  ]) {
    await bar(page).getByRole('link', { name }).click()
    await page.waitForURL(path)
    await expect(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible()
    await expect(bar(page).locator('[aria-current="page"]')).toHaveText([name])
  }
})

test('the print sheet and the page of a piece are not dead ends', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')

  await page.goto(`/etiquetas/imprimir?pieza=${id}`)
  await expect(page.getByTestId('label')).toHaveCount(1)
  await expect(bar(page).locator('[aria-current="page"]')).toHaveText(['Etiquetas QR'])
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByTestId('label')).toBeVisible()
  await expect(bar(page)).toBeHidden()
  await expect(page.getByRole('contentinfo')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  await bar(page).getByRole('link', { name: 'Registrar' }).click()
  await page.waitForURL('/')

  await page.goto(`/p/${id}`)
  await expect(page.getByRole('heading', { name: PRODUCT.code })).toBeVisible()
  await expect(bar(page).locator('[aria-current="page"]')).toHaveCount(0)
  await bar(page).getByRole('link', { name: 'Inventario' }).click()
  await page.waitForURL('/lista-inventario')
})

test('from a new label to the stock list', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await stubProductSearch(page)
  await page.goto('/etiquetas')
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await page.getByRole('button', { name: 'Imprimir' }).click()
  await page.waitForURL(/\/etiquetas\/imprimir/)

  await bar(page).getByRole('link', { name: 'Escanear' }).click()
  await page.waitForURL('/escanear')
  await page.getByLabel('Rack', { exact: true }).fill('A14')
  await page.getByRole('button', { name: 'Usar este rack' }).click()
  await page.getByLabel('Número de la etiqueta').fill(sql('SELECT id FROM public.stock_pieces'))
  await page.getByRole('button', { name: 'Agregar' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
  await expect(page.getByText('1 pieza guardada')).toBeVisible()

  await bar(page).getByRole('link', { name: 'Inventario' }).click()
  await expect(page.getByRole('tabpanel').getByRole('row').nth(1)).toHaveText(/RQ00003GT\s*A14\s*1/)
})

test('the bar is the only way to the scanner', async ({ page, context }) => {
  const [id] = printLabels(1)
  const toScanner = page.locator('a[href^="/escanear"]')
  const hint = page.getByText('Escanéala al ponerla en un rack')
  const everyPage = ['/', '/etiquetas', `/etiquetas/imprimir?pieza=${id}`, `/p/${id}`, '/lista-inventario']

  const expectOnlyTheBar = async () => {
    for (const path of everyPage) {
      await page.goto(path)
      if (path === '/lista-inventario') await page.getByRole('tab', { name: 'Piezas con QR' }).click()
      await expect(bar(page).getByRole('link', { name: 'Escanear' })).toBeVisible()
      await expect(toScanner, path).toHaveCount(1)
    }
  }

  await signInAs(context, 'editor')
  await expectOnlyTheBar()
  await page.goto(`/p/${id}`)
  await expect(hint).toBeVisible()

  asRole('editor', `SELECT public.scan_stock_piece_in(${id}, 'A14', gen_random_uuid())`)
  await expectOnlyTheBar()
  await page.goto(`/p/${id}`)
  await expect(page.getByTestId('status')).toHaveText('En rack A14')
  await expect(hint).toHaveCount(0)

  const [another] = printLabels(1)
  await signInAs(context, 'viewer')
  for (const path of ['/', `/p/${another}`, '/lista-inventario']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 2 })).toBeVisible()
    await expect(toScanner).toHaveCount(0)
  }
})

test('the bar only offers what the role can do', async ({ page, context }) => {
  for (const role of ['viewer', 'quality_assurance'] as const) {
    await signInAs(context, role)
    await page.goto('/')
    await expect(bar(page).getByRole('link')).toHaveText(['Inventario'])
    await page.getByRole('main').getByRole('link', { name: 'Inventario' }).click()
    await page.waitForURL('/lista-inventario')
  }
})

for (const width of [390, 1280]) {
  test(`the bar is below the header and the welcome, ${width} px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 })
    await signInAs(context, 'editor')
    for (const path of ['/', '/lista-inventario']) {
      await page.goto(path)
      await expect(page.getByRole('banner').getByRole('link')).toHaveText([/Primeko Stock/])
      const header = (await page.getByRole('banner').boundingBox())!
      const nav = (await bar(page).boundingBox())!
      const main = (await page.getByRole('main').boundingBox())!
      const welcome = (await page.getByText('Bienvenido').boundingBox())!
      expect(welcome.y).toBeGreaterThanOrEqual(header.y + header.height)
      expect(nav.y).toBeGreaterThanOrEqual(welcome.y + welcome.height)
      expect(main.y).toBeGreaterThanOrEqual(nav.y + nav.height)
    }
  })
}

for (const width of [320, 390]) {
  test(`the bar fits a phone ${width} px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 700 })
    await signInAs(context, 'super_admin')
    for (const path of ['/', '/etiquetas', '/escanear', '/lista-inventario', '/racks']) {
      await page.goto(path)
      const links = await bar(page).getByRole('link').all()
      expect(links.length).toBe(5)
      let previousRight = 0
      for (const link of links) {
        const box = (await link.boundingBox())!
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.x).toBeGreaterThanOrEqual(previousRight)
        previousRight = box.x + box.width
        expect(await link.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      }
      expect(previousRight).toBeLessThanOrEqual(width)
    }
  })
}

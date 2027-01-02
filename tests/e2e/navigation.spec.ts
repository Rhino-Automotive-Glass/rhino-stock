import { expect, test, type Page } from '@playwright/test'
import { PRODUCT, asRole, isStandalone, printLabels, sql } from '../api/fixtures.ts'
import { PRODUCT_NAME, containing } from '../api/session.ts'
import { chooseRack, signInAs } from './helpers.ts'

const bar = (page: Page) => page.getByRole('navigation', { name: 'Principal' })

test.beforeEach(async ({ page }) => {
  sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
  await page.addInitScript(() => { window.print = () => {} })
})

test('an editor goes back and forth between labels, racks and the stock list', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/')
  await page.waitForURL('/racks')
  await expect(bar(page).getByRole('link')).toHaveText(['Racks', 'Etiquetas QR', 'Inventario'])

  for (const [name, path, heading] of [
    ['Etiquetas QR', '/etiquetas', 'Etiquetas QR'],
    ['Racks', '/racks', 'Racks'],
    ['Inventario', '/lista-inventario', 'Lista de Inventario'],
    ['Racks', '/racks', 'Racks'],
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
  await bar(page).getByRole('link', { name: 'Racks' }).click()
  await page.waitForURL('/racks')

  await page.goto(`/p/${id}`)
  await expect(page.getByRole('heading', { name: PRODUCT.code })).toBeVisible()
  await expect(bar(page).locator('[aria-current="page"]')).toHaveCount(0)
  await bar(page).getByRole('link', { name: 'Inventario' }).click()
  await page.waitForURL('/lista-inventario')
})

test('from a new label to the stock list', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')
  await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await page.getByRole('button', { name: 'Imprimir', exact: true }).click()
  await page.waitForURL(/\/etiquetas\/imprimir/)

  await bar(page).getByRole('link', { name: 'Racks' }).click()
  await page.waitForURL('/racks')
  await chooseRack(page, 'A14')
  await page.getByLabel('Número de la etiqueta').fill(sql('SELECT id FROM public.stock_pieces'))
  await page.getByRole('button', { name: 'Agregar' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
  await expect(page.getByText('1 pieza guardada')).toBeVisible()

  await bar(page).getByRole('link', { name: 'Inventario' }).click()
  await expect(page.getByRole('tabpanel').getByRole('row').nth(1)).toHaveText(/RQ00003GT\s*A14\s*1/)
})

test('nothing links to the old scanner address; the bar leads to Racks', async ({ page, context }) => {
  const [id] = printLabels(1)
  const toScanner = page.locator('a[href^="/escanear"]')
  const hint = page.getByText('Escanéala al ponerla en un rack')
  const everyPage = ['/', '/etiquetas', `/etiquetas/imprimir?pieza=${id}`, `/p/${id}`, '/lista-inventario']

  const expectOnlyTheBar = async () => {
    for (const path of everyPage) {
      await page.goto(path)
      if (path === '/lista-inventario') await page.getByRole('tab', { name: 'Piezas con QR' }).click()
      await expect(bar(page).getByRole('link', { name: 'Racks' })).toBeVisible()
      await expect(toScanner, path).toHaveCount(0)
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
  for (const [role, links] of [
    ['viewer', ['Inventario']],
    ['quality_assurance', ['Inventario', 'Movimientos']],
  ] as const) {
    await signInAs(context, role)
    await page.goto('/')
    await page.waitForURL('/lista-inventario')
    await expect(bar(page).getByRole('link')).toHaveText([...links])
    await expect(page.getByRole('navigation', { name: 'Modo' })).toHaveCount(0)
  }
})

for (const width of [390, 1280]) {
  test(`the workspace places navigation before content on phones and beside it on desktop, ${width} px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 })
    await signInAs(context, 'editor')
    for (const path of ['/', '/lista-inventario']) {
      await page.goto(path)
      await expect(page.getByRole('banner').getByRole('link')).toHaveText([containing(PRODUCT_NAME)])
      const header = (await page.getByRole('banner').boundingBox())!
      const nav = (await bar(page).boundingBox())!
      const main = (await page.getByRole('main').boundingBox())!
      const modes = page.getByRole('navigation', { name: 'Modo' })
      await expect(modes.getByRole('link')).toHaveText(['Entrada', 'Mover', 'Salida'])
      expect(nav.y).toBeGreaterThanOrEqual(header.y + header.height)
      if (width >= 1280) expect(main.x).toBeGreaterThanOrEqual(nav.x + nav.width)
      else expect(main.y).toBeGreaterThanOrEqual(nav.y + nav.height)
      await expect(page.getByText('Bienvenido')).toBeVisible()
    }
  })
}

for (const width of [320, 390]) {
  test(`the bar fits a phone ${width} px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 700 })
    await signInAs(context, 'super_admin')
    // Productos is the fifth, only where the installation has its own.
    const products = isStandalone() ? ['/productos', '/productos/importar'] : []
    for (const path of ['/', '/etiquetas', '/lista-inventario', '/racks', '/movimientos', ...products]) {
      await page.goto(path)
      const links = await bar(page).getByRole('link').all()
      expect(links.length).toBe(isStandalone() ? 5 : 4)
      let previousRight = 0
      for (const link of links) {
        const box = (await link.boundingBox())!
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.x).toBeGreaterThanOrEqual(previousRight)
        previousRight = box.x + box.width
        expect(await link.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      }
      expect(previousRight).toBeLessThanOrEqual(width)
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width)
    }
  })
}

test('daily operations are available directly from inventory and reflect the active task', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/lista-inventario')
  const modes = page.getByRole('navigation', { name: 'Modo' })
  await expect(modes.locator('[aria-current="page"]')).toHaveCount(0)
  await modes.getByRole('link', { name: 'Salida' }).click()
  await page.waitForURL('/racks?modo=salida')
  await expect(modes.getByRole('link', { name: 'Salida' })).toHaveAttribute('aria-current', 'page')
  await modes.getByRole('link', { name: 'Mover' }).click()
  await page.waitForURL('/racks?modo=mover')
  await expect(modes.getByRole('link', { name: 'Mover' })).toHaveAttribute('aria-current', 'page')
  await modes.getByRole('link', { name: 'Entrada' }).click()
  await page.waitForURL('/racks')
  await expect(modes.getByRole('link', { name: 'Entrada' })).toHaveAttribute('aria-current', 'page')
})

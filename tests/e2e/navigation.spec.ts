import { expect, test, type Page } from '@playwright/test'
import { PRODUCT, printLabels, sql } from '../api/session.ts'
import { signInAs } from './helpers.ts'

const bar = (page: Page) => page.getByRole('navigation', { name: 'Principal' })

test.beforeEach(async ({ page }) => {
  sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
  await page.addInitScript(() => { window.print = () => {} })
})

test('an editor goes back and forth between labels, registering and the stock list', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/')
  await expect(bar(page).getByRole('link')).toHaveText(['Registrar', 'Etiquetas QR', 'Inventario'])

  for (const [name, path, heading] of [
    ['Etiquetas QR', '/etiquetas', 'Etiquetas QR'],
    ['Registrar', '/', 'Registro de Inventario'],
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

test('the bar only offers what the role can do', async ({ page, context }) => {
  for (const role of ['viewer', 'quality_assurance'] as const) {
    await signInAs(context, role)
    await page.goto('/')
    await expect(bar(page).getByRole('link')).toHaveText(['Inventario'])
    await page.getByRole('main').getByRole('link', { name: 'Inventario' }).click()
    await page.waitForURL('/lista-inventario')
  }
})

for (const width of [320, 390]) {
  test(`the bar fits a phone ${width} px wide`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 700 })
    await signInAs(context, 'super_admin')
    for (const path of ['/', '/etiquetas', '/lista-inventario']) {
      await page.goto(path)
      const links = await bar(page).getByRole('link').all()
      expect(links.length).toBeGreaterThanOrEqual(3)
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

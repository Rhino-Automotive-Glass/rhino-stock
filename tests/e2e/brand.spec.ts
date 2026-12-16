import { expect, test } from '@playwright/test'
import { signInAs } from './helpers.ts'

// Temporary, for a demo: the app shows the Primeko name and logo.
test('the demo shows the Primeko name and logo, never Rhino Stock', async ({ page, context }) => {
  await page.goto('/login')
  await expect(page).toHaveTitle(/^Primeko Stock/)
  await expect(page.getByText('Primeko Stock', { exact: true })).toBeVisible()
  await expect(page.getByText(/Rhino Stock/)).toHaveCount(0)

  await signInAs(context, 'admin')
  for (const path of ['/', '/etiquetas', '/escanear', '/lista-inventario', '/racks']) {
    await page.goto(path)
    await expect(page).toHaveTitle(/Primeko Stock/)
    const logo = page.getByRole('banner').locator('img')
    await expect(logo).toHaveAttribute('src', /primeko_logo\.jpg/)
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0)
    await expect(page.getByRole('banner').getByRole('link')).toHaveText(/Primeko Stock/)
    await expect(page.getByRole('contentinfo')).toHaveText('Primeko Stock - Gestion de Inventario')
    await expect(page.getByText(/Rhino Stock/)).toHaveCount(0)
  }
})

import { expect, test } from '@playwright/test'
import { signInAs } from './helpers.ts'

// The Primeko demo is over: the app shows the Rhino Stock name and mark again.
test('the app shows the Rhino Stock name and mark, never Primeko', async ({ page, context }) => {
  await page.goto('/login')
  await expect(page).toHaveTitle(/^Rhino Stock/)
  await expect(page.getByText('Rhino Stock', { exact: true })).toBeVisible()
  await expect(page.getByText(/Primeko/)).toHaveCount(0)

  await signInAs(context, 'admin')
  for (const path of ['/', '/etiquetas', '/lista-inventario', '/racks']) {
    await page.goto(path)
    await expect(page).toHaveTitle(/Rhino Stock/)
    await expect(page.getByRole('banner').locator('img[src*="primeko"]')).toHaveCount(0)
    await expect(page.getByRole('banner').getByRole('link').locator('svg')).toBeVisible()
    await expect(page.getByRole('banner').getByRole('link')).toHaveText(/Rhino Stock/)
    await expect(page.getByRole('contentinfo')).toHaveText('Rhino Stock - Gestion de Inventario')
    await expect(page.getByText(/Primeko/)).toHaveCount(0)
  }
})

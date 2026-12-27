import { expect, test } from '@playwright/test'
import { PRODUCT_NAME, containing, instance } from '../api/session.ts'
import { signInAs } from './helpers.ts'

// Each installation shows its own configured name: "Rhino Stock" with the
// rhino profile, "Alfa Stock" for customer A, plain "Stock" for customer B.
// The Primeko demo is over and never comes back.
test(`the app shows its installation's name (${PRODUCT_NAME}) and mark, never Primeko`, async ({ page, context }) => {
  await page.goto('/login')
  await expect(page).toHaveTitle(new RegExp(`^${containing(PRODUCT_NAME).source}`))
  await expect(page.getByText(PRODUCT_NAME, { exact: true })).toBeVisible()
  await expect(page.getByText(/Primeko/)).toHaveCount(0)
  if (instance.installation.customerId !== 'rhino') {
    await expect(page.getByText(/Rhino/)).toHaveCount(0)
    await expect(page.locator('img[src*="parabrisas"]')).toHaveCount(0)
  }

  await signInAs(context, 'admin')
  for (const path of ['/', '/etiquetas', '/lista-inventario', '/racks']) {
    await page.goto(path)
    await expect(page).toHaveTitle(containing(PRODUCT_NAME))
    await expect(page.getByRole('banner').locator('img[src*="primeko"]')).toHaveCount(0)
    await expect(page.getByRole('banner').getByRole('link').locator('svg')).toBeVisible()
    await expect(page.getByRole('banner').getByRole('link')).toHaveText(containing(PRODUCT_NAME))
    await expect(page.getByRole('contentinfo')).toHaveText(`${PRODUCT_NAME} - Gestion de Inventario`)
    await expect(page.getByText(/Primeko/)).toHaveCount(0)
    if (instance.installation.customerId !== 'rhino') await expect(page.getByText(/Rhino/)).toHaveCount(0)
  }
})

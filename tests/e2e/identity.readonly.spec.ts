import { expect, test } from '@playwright/test'
import { APP, PRODUCT_NAME, containing, instance } from '../api/session.ts'
import { signInAs } from './helpers.ts'

// Read-only: safe on a verified pre-provisioned target. Signs in, opens pages,
// and changes nothing in the database.

test('a person without a role is shown as such, never as a viewer', async ({ page, context }) => {
  await signInAs(context, 'norole')
  await page.goto('/lista-inventario')
  const welcome = page.getByText(/^Bienvenido /)
  await expect(welcome).toContainText('norole@example.test')
  await expect(welcome).toContainText('Sin rol asignado')
  await expect(welcome).not.toContainText(/viewer|Viewer/)
})

test('a viewer is shown with the viewer role', async ({ page, context }) => {
  await signInAs(context, 'viewer')
  await page.goto('/lista-inventario')
  await expect(page.getByText(/^Bienvenido /)).toContainText('Viewer')
})

test('the user menu links to this installation\'s Access, when it has one', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/lista-inventario')
  await page.getByRole('button', { name: 'Menú de usuario' }).click()
  const access = page.getByRole('link', { name: /^Ir a .*Access$/ })
  if (instance.installation.accessOrigin) {
    await expect(access).toHaveAttribute('href', `${instance.installation.accessOrigin}/`)
  } else {
    await expect(access).toHaveCount(0)
  }
})

test(`the sign-in page is ${PRODUCT_NAME}'s, on this origin only`, async ({ page, request }) => {
  await page.goto('/login')
  await expect(page).toHaveTitle(new RegExp(`^${containing(PRODUCT_NAME).source}`))
  if (instance.installation.auth) {
    // A deployment answers only on its own origin.
    const other = await request.get(`${APP.replace('localhost', '127.0.0.1')}/login`, { failOnStatusCode: false }).catch(() => null)
    if (other) expect(other.status()).toBe(400)
  }
})

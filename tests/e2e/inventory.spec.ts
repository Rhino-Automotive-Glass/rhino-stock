import { expect, test } from '@playwright/test'
import { asRole, resetRacks, sql } from '../api/fixtures.ts'
import { signInAs } from './helpers.ts'

test('approval requires another review after someone changes the count', async ({ page, context }) => {
  resetRacks()
  try {
    await signInAs(context, 'admin')
    await page.goto('/lista-inventario')
    const verify = page.getByRole('checkbox', { name: 'Mark as verified' })
    await expect(verify).toBeVisible()
    asRole('editor', 'UPDATE public.product_stock SET unidades_2 = 7')
    await verify.click()
    await expect(page.getByRole('tabpanel', { name: 'Conteo manual' }).getByRole('alert')).toContainText('El registro cambió')
    await expect(verify).not.toBeChecked()
    await expect(page.getByText('7', { exact: true })).toBeVisible()
    expect(sql('SELECT confirmado_por FROM public.product_stock')).toBe('')
    await verify.click()
    await expect(verify).toBeChecked()
    expect(sql('SELECT confirmado_por FROM public.product_stock')).toBe('admin@example.test')
  } finally {
    sql('UPDATE public.product_stock SET confirmado_por=NULL, unidades_2=NULL, contado_por_2=NULL')
  }
})

test('a stale edit keeps the newer count and shows it on reopening', async ({ page, context }) => {
  resetRacks()
  try {
    await signInAs(context, 'admin')
    await page.goto('/lista-inventario')
    const edit = page.getByRole('button', { name: 'Edit item' })
    const count = page.getByLabel('Unidades (tu conteo)')
    await edit.click()
    await count.fill('8')
    asRole('admin', 'UPDATE public.product_stock SET unidades = 6')
    await page.getByRole('button', { name: 'Guardar Cambios' }).click()
    await expect(page.getByText(/Cierra el editor/)).toBeVisible()
    expect(sql('SELECT unidades FROM public.product_stock')).toBe('6')
    await page.getByRole('button', { name: 'Cancelar' }).click()
    await edit.click()
    await expect(count).toHaveValue('6')
  } finally {
    resetRacks()
  }
})

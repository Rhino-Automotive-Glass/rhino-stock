import { expect, test } from '@playwright/test'
import { PRODUCT, asRole, printLabels, sql } from '../api/fixtures.ts'
import { labelOf } from '../api/session.ts'
import { readQrCodes, signInAs } from './helpers.ts'

const today = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Mexico_City',
}).format(new Date())

test.beforeEach(async ({ page }) => {
  sql('TRUNCATE public.stock_pieces, public.stock_piece_events')
  // The print dialog would block the test: count how often it opens instead.
  await page.addInitScript(() => {
    const counted = window as unknown as { printed: number }
    counted.printed = 0
    window.print = () => { counted.printed += 1 }
  })
})

test('an editor prints three labels, once, even with a double click', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')

  await expect(page.getByLabel('Producto')).toHaveCount(0)
  await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Imprimir etiquetas nuevas' })).toBeVisible()
  const print = page.getByRole('button', { name: 'Imprimir', exact: true })
  await expect(print).toBeDisabled()
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await page.getByLabel('Cantidad').fill('3')
  await print.dblclick()

  await page.waitForURL(/\/etiquetas\/imprimir\?lote=/)
  const labels = page.getByTestId('label')
  await expect(labels).toHaveCount(3)
  expect(sql('SELECT count(*) FROM public.stock_pieces')).toBe('3')

  const ids = sql('SELECT id FROM public.stock_pieces ORDER BY id').split('\n').map(Number)
  for (const [index, id] of ids.entries()) {
    const label = labels.nth(index)
    await expect(label).toContainText(PRODUCT.code)
    await expect(label).toContainText(`No. ${String(id).padStart(6, '0')}`)
    await expect(label).toContainText(today)
    expect(await readQrCodes(await label.screenshot())).toEqual([labelOf(id)])
  }
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1)

  await page.reload()
  await expect(labels).toHaveCount(3)
  expect(sql('SELECT count(*) FROM public.stock_pieces')).toBe('3')

  // One label per page, at the size of the label, and nothing else on paper.
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
  const pages = [...pdf.matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)]
    .map(([, width, height]) => [Math.round((Number(width) / 72) * 25.4), Math.round((Number(height) / 72) * 25.4)])
  expect(pages).toEqual([[60, 30], [60, 30], [60, 30]])
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('button', { name: 'Imprimir', exact: true })).toBeHidden()
})

test('changing the order after a failed print makes new labels, not the old ones', async ({ page, context }) => {
  await signInAs(context, 'editor')
  // The labels are made, but the answer never reaches the browser.
  await page.route('**/api/labels', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  await page.goto('/etiquetas')
  await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await page.getByLabel('Cantidad').fill('2')
  await page.getByRole('button', { name: 'Imprimir', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Sin conexión' })).toBeVisible()

  await page.getByLabel('Cantidad').fill('1')
  await page.getByRole('button', { name: 'Imprimir', exact: true }).click()
  await page.waitForURL(/\/etiquetas\/imprimir\?lote=/)
  await expect(page.getByTestId('label')).toHaveCount(1)
})

test('a long product code stays inside the label', async ({ page, context }) => {
  const [id] = printLabels(1)
  sql(`UPDATE public.stock_pieces SET etiquetado = 'PARABRISAS-DEMASIADO-LARGO-01' WHERE id = ${id}`)
  await signInAs(context, 'editor')
  await page.goto(`/etiquetas/imprimir?pieza=${id}`)
  const label = page.getByTestId('label')
  await expect(label).toContainText('PARABRISAS-DEMASIADO-LARGO-01')
  expect(await label.evaluate((element) => {
    const edge = element.getBoundingClientRect()
    return [...element.querySelectorAll('*')].every((child) => {
      const box = child.getBoundingClientRect()
      return box.right <= edge.right + 0.5 && box.bottom <= edge.bottom + 0.5
    })
  })).toBe(true)
})

test('a free label can be cancelled from its window; one in a rack cannot', async ({ page, context }) => {
  const ids = printLabels(3)
  const [scanned] = printLabels(1)
  asRole('editor', `SELECT public.scan_stock_piece_in(${scanned}, 'A14', gen_random_uuid())`)
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')

  const free = page.getByRole('region', { name: 'Libres para usar' })
  await expect(free.getByRole('button', { name: /^No\./ })).toHaveCount(3)
  await free.getByRole('button', { name: `No. ${String(ids[0]).padStart(6, '0')}` }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar etiqueta' }).click()
  await expect(free.getByRole('button', { name: /^No\./ })).toHaveCount(2)
  expect(sql(`SELECT status FROM public.stock_pieces WHERE id = ${ids[0]}`)).toBe('cancelled')

  await page.getByRole('region', { name: 'Asignadas' }).getByRole('button', { name: /^No\./ }).click()
  await expect(page.getByRole('dialog')).toContainText('En rack A14')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Cancelar etiqueta' })).toHaveCount(0)
})

test('roles without the permission cannot print', async ({ page, context }) => {
  printLabels(1)
  for (const role of ['viewer', 'quality_assurance'] as const) {
    await signInAs(context, role)
    await page.goto('/etiquetas')
    await expect(page.getByText('Tu cuenta no puede imprimir etiquetas.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Imprimir', exact: true })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Libres para usar' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Inventario', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Etiquetas QR' })).toHaveCount(0)
  }
  await page.goto(`/etiquetas/imprimir?pieza=${sql('SELECT id FROM public.stock_pieces')}`)
  await expect(page.getByText('Tu cuenta no puede imprimir etiquetas.')).toBeVisible()
  await expect(page.getByTestId('label')).toHaveCount(0)
})

test('the page of a piece shows what it is, where it is and its history', async ({ page, context }) => {
  const [id] = printLabels(1)
  asRole('admin', `SELECT public.scan_stock_piece_in(${id}, 'a14', gen_random_uuid())`)
  await signInAs(context, 'viewer')
  await page.goto(`/p/${id}`)
  await expect(page.getByRole('heading', { name: PRODUCT.code })).toBeVisible()
  await expect(page.getByText(`No. ${String(id).padStart(6, '0')}`)).toBeVisible()
  await expect(page.getByTestId('status')).toHaveText('En rack A14')
  const history = page.getByRole('region', { name: 'Historial' }).getByRole('listitem')
  await expect(history).toHaveCount(2)
  await expect(history.first()).toContainText('Entró al rack A14')
  await expect(history.first()).toContainText('admin@example.test')
  await expect(history.last()).toContainText('Etiqueta impresa')
  await expect(page.getByRole('button', { name: 'Reimprimir' })).toHaveCount(0)

  for (const missing of ['/p/999999', '/p/abc']) {
    await page.goto(missing)
    await expect(page.getByText('Esta etiqueta no existe.')).toBeVisible()
  }
})

test('reprinting keeps the number and is recorded', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto(`/p/${id}`)
  await page.getByRole('button', { name: 'Reimprimir' }).click()
  await page.waitForURL(`/etiquetas/imprimir?pieza=${id}`)
  await expect(page.getByTestId('label')).toHaveCount(1)
  expect(sql(`SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = ${id}`)).toBe('printed,reprinted')

  asRole('editor', `SELECT public.cancel_stock_label(${id}, gen_random_uuid())`)
  await page.reload()
  await expect(page.getByTestId('label')).toHaveCount(0)
  await expect(page.getByText('No hay etiquetas para imprimir.')).toBeVisible()
})

test('only the original user can resume a lost batch after reload', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.route('**/api/labels', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  await page.goto('/etiquetas')
  await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await page.getByLabel('Cantidad').fill('2')
  await page.getByRole('button', { name: 'Imprimir', exact: true }).click()
  await expect(page.getByText(/Sin conexión/)).toBeVisible()
  const resume = page.getByRole('button', { name: 'Retomar impresión' })
  await signInAs(context, 'admin')
  await page.reload()
  await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Imprimir etiquetas nuevas' })).toBeVisible()
  await expect(resume).toHaveCount(0)
  await signInAs(context, 'editor')
  await page.reload()
  await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
  await resume.click()
  await expect(page.getByTestId('label')).toHaveCount(2)
  expect(sql('SELECT count(*) FROM public.stock_pieces')).toBe('2')
})

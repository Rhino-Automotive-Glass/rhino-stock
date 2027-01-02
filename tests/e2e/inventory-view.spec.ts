import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import {
  OTHER_PRODUCT, PRODUCT, asRole, clearOverrides, isStandalone, overridePermission, printLabels, resetRacks, sql,
} from '../api/fixtures.ts'
import type { Role } from '../api/session.ts'
import { chooseRack, rackButton, rackPicker, signInAs } from './helpers.ts'

// What the screens do for a person who may not see the inventory, and when that
// permission is taken away or given back while a page is open.

const no = (id: number) => `No. ${formatPieceNumber(id)}`
const deny = (role: Role) => overridePermission(role, 'view.inventory', false)
const bar = (page: Page) => page.getByRole('navigation', { name: 'Principal' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const product = (page: Page) => page.getByText(PRODUCT.code).filter({ visible: true })
const NO_VIEW = 'Tu cuenta no puede ver el inventario'
const putIn = (id: number, rack: string) =>
  asRole('admin', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`)
const type = async (page: Page, id: number) => {
  const typed = page.locator('form').filter({ has: page.getByLabel('Número de la etiqueta') })
  await typed.getByLabel('Número de la etiqueta').fill(String(id))
  await typed.getByRole('button', { name: 'Agregar' }).click()
}

// What the browser does when the person goes to another tab or application, and returns.
const setVisible = (page: Page, state: 'hidden' | 'visible') => page.evaluate((value) => {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}, state)
const leaveAndReturn = async (page: Page) => {
  await setVisible(page, 'hidden')
  await setVisible(page, 'visible')
}

/** Notes every moment in which `text` is on the screen, from now on. */
const watchFor = (page: Page, text: string) => page.evaluate((wanted) => {
  const seen: string[] = []
  Object.assign(window, { seen })
  const look = () => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement
      if (walker.currentNode.textContent?.includes(wanted) && parent?.checkVisibility({ visibilityProperty: true })) {
        seen.push(location.pathname)
      }
    }
  }
  new MutationObserver(look).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true })
}, text)
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: string[] }).seen)

let first: number, second: number, third: number

test.beforeEach(async ({ page }) => {
  clearOverrides()
  resetRacks()
  ;[first, second, third] = printLabels(3)
  putIn(first, 'A14')
  await page.addInitScript(() => { window.print = () => {} })
})
test.afterAll(() => {
  clearOverrides()
  resetRacks()
})

const openList = async (page: Page) => {
  await page.goto('/lista-inventario')
  await page.getByRole('tab', { name: 'Piezas con QR' }).click()
  await expect(page.getByRole('tabpanel').getByRole('row').nth(1)).toHaveText(/RQ00003GT\s*A14\s*1/)
}

test('an open list goes away when the permission does, and is back when it is', async ({ page, context }) => {
  await signInAs(context, 'viewer')
  await openList(page)

  // Leaving hides it at once, whatever the reason; the same permission shows it where it was.
  await setVisible(page, 'hidden')
  await expect(product(page)).toHaveCount(0)
  await setVisible(page, 'visible')
  await expect(product(page).first()).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Piezas con QR' })).toHaveAttribute('aria-selected', 'true')

  deny('viewer')
  await setVisible(page, 'hidden')
  await watchFor(page, PRODUCT.code)
  await setVisible(page, 'visible')
  await expect(page.getByText(`${NO_VIEW}.`)).toBeVisible()
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
  expect(await seen(page)).toEqual([])
  await expect(bar(page).getByRole('link', { name: 'Inventario' })).toHaveCount(0)
  await expect(page.getByText('No hay registros')).toHaveCount(0)

  // The same session, the same page: nothing to sign in to again.
  clearOverrides()
  await leaveAndReturn(page)
  await expect(page.getByRole('tab', { name: 'Piezas con QR' })).toBeVisible()
  await expect(bar(page).getByRole('link', { name: 'Inventario' })).toBeVisible()
})

test('a stale tab: any new page is refused, and Back does not bring the old one', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await openList(page)
  await bar(page).getByRole('link', { name: 'Etiquetas QR' }).click()
  await page.waitForURL('/etiquetas')
  await expect(product(page).first()).toBeVisible()

  // Back with the permission: the list, as always.
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Lista de Inventario' })).toBeVisible()
  await page.goForward()
  await expect(product(page).first()).toBeVisible()

  deny('admin')
  await watchFor(page, 'A14')
  await page.goBack()
  await page.waitForURL('/lista-inventario')
  await expect(page.getByText(`${NO_VIEW}.`)).toBeVisible()
  expect(await seen(page)).not.toContain('/lista-inventario')
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
  await page.goForward()
  await page.waitForURL('/etiquetas')
  await expect(page.getByText('aquí no aparecen las etiquetas impresas')).toBeVisible()
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)

  clearOverrides()
  await page.goBack()
  await expect(page.getByRole('tab', { name: 'Piezas con QR' })).toBeVisible()
})

test('Back to a page that the browser itself kept, or loads again', async ({ page, context }) => {
  await signInAs(context, 'viewer')
  await openList(page)
  await page.goto('about:blank')
  deny('viewer')
  await page.goBack()
  await expect(page.getByText(`${NO_VIEW}.`)).toBeVisible()
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
})

test('without a connection nobody can tell: hidden, not lost, and never called a refusal', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')
  await page.getByRole('button', { name: new RegExp(`^${no(second)}`) }).click()
  await expect(page.getByRole('dialog')).toContainText(PRODUCT.code)

  await page.route('**/api/access', (route) => route.abort())
  await leaveAndReturn(page)
  await expect(page.getByText('No se pudo comprobar tu acceso al inventario.')).toBeVisible()
  await expect(product(page)).toHaveCount(0)
  await expect(page.getByText(NO_VIEW)).toHaveCount(0)
  await expect(button(page, 'Imprimir etiquetas nuevas')).toBeVisible()

  await page.unroute('**/api/access')
  await button(page, 'Reintentar').click()
  await expect(page.getByRole('dialog')).toContainText(PRODUCT.code)
})

test('another account, or none, in the same browser sees nothing of the first', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await openList(page)
  await signInAs(context, 'viewer')
  await leaveAndReturn(page)
  await expect(page.getByText('En este navegador entró otra cuenta.')).toBeVisible()
  await expect(product(page)).toHaveCount(0)
  await button(page, 'Recargar la página').click()
  await expect(page.getByText('viewer@example.test')).toBeVisible()

  await openList(page)
  await context.clearCookies()
  await leaveAndReturn(page)
  await expect(page.getByText('Tu sesión terminó.')).toBeVisible()
  await expect(product(page)).toHaveCount(0)
})

test('whoever stops confirming counts stops seeing the counts of others, in the list that is open', async ({ page, context }) => {
  sql(`INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
       VALUES ('CIEGO-1', 'A14', 987, 'admin@example.test', 'admin@example.test', 'admin@example.test')`)
  try {
    await signInAs(context, 'quality_assurance')
    await page.goto('/lista-inventario')
    await page.getByRole('tab', { name: 'Conteo manual' }).click()
    await expect(page.getByText('987').filter({ visible: true }).first()).toBeVisible()
    overridePermission('quality_assurance', 'approve.inventory', false)
    await leaveAndReturn(page)
    await expect(bar(page).getByRole('link', { name: 'Movimientos' })).toHaveCount(0)
    await expect(page.getByText('CIEGO-1').filter({ visible: true }).first()).toBeVisible()
    await expect(page.getByText('987')).toHaveCount(0)
  } finally {
    sql(`DELETE FROM public.product_stock WHERE etiquetado = 'CIEGO-1'`)
  }
})

test('movements: the page, the open page and its download link', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await page.goto('/movimientos')
  await expect(product(page).first()).toBeVisible()
  const link = (await page.getByRole('link', { name: /CSV/ }).getAttribute('href'))!
  expect((await page.request.get(link)).status()).toBe(200)

  deny('admin')
  const file = await page.request.get(link)
  expect([file.status(), await file.json()]).toEqual([403, { error: NO_VIEW }])
  await leaveAndReturn(page)
  await expect(page.getByText('y los movimientos son parte de él')).toBeVisible()
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
  await expect(page.getByRole('link', { name: /CSV/ })).toHaveCount(0)
  await expect(bar(page).getByRole('link', { name: 'Movimientos' })).toHaveCount(0)
})

test('a QR code opens the same page for any number, and the actions of who prints', async ({ page, context }) => {
  deny('viewer')
  await signInAs(context, 'viewer')
  for (const id of [first, 999999]) {
    await page.goto(`/p/${id}`)
    await expect(page.getByText(no(id))).toBeVisible()
    await expect(page.getByText(NO_VIEW)).toBeVisible()
    await expect(page.getByRole('main').getByRole('button')).toHaveCount(0)
  }

  deny('editor')
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
  const byNumber = page.getByLabel('Reimprimir, corregir o cancelar una etiqueta')
  await byNumber.fill('RQ0000')
  await button(page, 'Abrir').click()
  await expect(page.getByText('Escribe solo el número de la etiqueta.')).toBeVisible()
  await byNumber.fill(String(second))
  await button(page, 'Abrir').click()
  await page.waitForURL(`/p/${second}`)
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)

  await button(page, 'Reimprimir').click()
  await page.waitForURL(/\/etiquetas\/imprimir/)
  await expect(page.getByTestId('label')).toHaveCount(1)
  await expect(page.getByTestId('label')).toContainText(PRODUCT.code)

  await page.goto(`/p/${second}`)
  page.on('dialog', (asked) => asked.accept())
  await button(page, 'Cancelar etiqueta').click()
  await expect(page.getByText('Etiqueta cancelada')).toBeVisible()
  expect(sql(`SELECT status FROM public.stock_pieces WHERE id = ${second}`)).toBe('cancelled')
  await page.goto(`/p/${first}`)
  await button(page, 'Cancelar etiqueta').click()
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  expect(sql(`SELECT status FROM public.stock_pieces WHERE id = ${first}`)).toBe('in_rack')
})

test('correcting a label by its number', async ({ page, context }) => {
  deny('editor')
  await signInAs(context, 'editor')
  await page.goto(`/p/${second}`)
  await page.getByRole('main').getByRole('button', { name: /Corregir/ }).click()
  await expect(page.getByText(/null|undefined/)).toHaveCount(0)
  await page.getByRole('combobox').fill('RS0017')
  await page.getByRole('option', { name: new RegExp(OTHER_PRODUCT.code) }).click()
  await page.getByRole('main').getByRole('button', { name: /^Corregir/ }).last().click()
  await expect.poll(() => sql(`SELECT etiquetado FROM public.stock_pieces WHERE id = ${second}`)).toBe(OTHER_PRODUCT.code)
})

test('printing still works: the labels just printed, and nobody else\'s', async ({ page, context }) => {
  deny('editor')
  await signInAs(context, 'editor')
  await page.goto('/etiquetas')
  await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
  await page.getByLabel('Producto').fill('RQ0000')
  await page.getByRole('option', { name: /RQ00003GT/ }).click()
  await button(page, 'Imprimir').click()
  await page.waitForURL(/\/etiquetas\/imprimir/)
  await expect(page.getByTestId('label')).toHaveCount(1)
  // Printing hides the page too: the paper must not come out blank.
  await setVisible(page, 'hidden')
  await expect(page.getByTestId('label')).toBeVisible()
  await setVisible(page, 'visible')

  const [others] = printLabels(1, 'admin')
  await page.goto(`/etiquetas/imprimir?pieza=${others}`)
  await expect(page.getByText('Aquí solo aparecen las etiquetas que tú imprimiste o reimprimiste.')).toBeVisible()
  await expect(page.getByTestId('label')).toHaveCount(0)
})

test('scanning in by number: the map says where, never what or that it is empty', async ({ page, context }) => {
  deny('editor')
  putIn(third, 'B35')
  await signInAs(context, 'editor')
  await page.goto('/')
  await page.waitForURL('/racks')
  await expect(bar(page).getByRole('link')).toHaveText(['Racks', 'Etiquetas QR'])
  await expect(page.getByText('4 racks en 2 áreas. Tu cuenta no puede ver lo que tienen.')).toBeVisible()
  await expect(page.getByText(/Vacío|\d+ piezas? en|conteo manual|con QR/)).toHaveCount(0)
  await expect(rackPicker(page)).toHaveCount(0)
  await expect(rackButton(page, 'A14')).toHaveCount(0)
  const search = page.getByRole('searchbox', { name: 'Buscar rack o área' })
  await expect(page.getByRole('searchbox')).toHaveCount(1)
  await search.fill('B35')
  await expect(button(page, 'Elegir B35')).toBeVisible()
  await expect(button(page, 'Elegir A14')).toHaveCount(0)
  await search.fill('RQ00003')
  await expect(page.getByText('No hay racks o áreas que coincidan.', { exact: false })).toBeVisible()
  await search.fill('')


  const asked: string[] = []
  page.on('request', (request) => { if (request.method() === 'GET' && /\/api\/(pieces|racks|inventory)/.test(request.url())) asked.push(request.url()) })
  await button(page, 'Elegir A14').click()
  await expect(page.getByRole('dialog')).toContainText('Tu cuenta no puede ver lo que hay en este rack.')
  await page.getByRole('dialog').getByRole('button', { name: 'Agregar piezas a A14' }).click()
  await type(page, second)
  await expect(page.getByRole('alertdialog')).toContainText(`¿Agregar ${no(second)} al rack A14?`)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
  await expect(page.getByText('1 pieza guardada')).toBeVisible()
  const scans = page.getByRole('list', { name: 'Escaneadas' }).getByRole('listitem')
  await expect(scans).toHaveText([`✓ ${no(second)} en A14`])

  await type(page, third)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toContainText(`${no(third)} ya está en otro rack`)
  await expect(page.getByRole('alertdialog')).not.toContainText(/B35|admin@|RQ0/)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Mover a A14' }).click()
  await expect(scans.first()).toHaveText(`✓ ${no(third)} movida a A14`)
  expect(sql(`SELECT count(*) FROM public.stock_pieces WHERE ubicacion = 'A14'`)).toBe('3')
  expect(asked).toEqual([])
})

test('moving and scanning out by number', async ({ page, context }) => {
  deny('editor')
  await signInAs(context, 'editor')
  await page.goto('/racks?modo=mover')
  await expect(page.getByText('No tienes piezas en mano. Escanea las que levantes.')).toBeVisible()
  await type(page, first)
  await expect(page.getByRole('list', { name: 'Escaneos' }).getByRole('listitem')).toHaveText([`✓ ${no(first)} levantada`])
  const hand = page.getByRole('region', { name: /^En mano/ })
  await expect(hand.getByRole('listitem')).toHaveText([no(first)])
  await expect(page.getByRole('banner').getByRole('link', { name: /^En mano/ })).toHaveText('En mano: 1')
  await button(page, 'Elegir B35').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Dejar 1 pieza aquí' }).click()
  await expect(page.getByText('Dejaste 1 pieza en B35')).toBeVisible()
  // The hand can show the piece before its second pick-up is saved.
  const pickedUp = page.waitForResponse('**/api/pieces/pick-up')
  await type(page, first)
  await pickedUp
  await expect(hand).toBeVisible()
  await button(page, 'Regresarlas a su rack').click()
  await expect(page.getByText('Regresaste 1 pieza a su rack de origen')).toBeVisible()
  expect(sql(`SELECT ubicacion FROM public.stock_pieces WHERE id = ${first}`)).toBe('B35')

  await page.goto('/racks?modo=salida')
  await type(page, first)
  await type(page, 999999)
  const leaving = page.getByRole('list', { name: 'Etiquetas escaneadas' }).getByRole('listitem')
  await expect(leaving).toHaveText([new RegExp(no(first)), /Esta etiqueta no existe/])
  await expect(leaving.first()).not.toContainText(PRODUCT.code)
  await expect(button(page, 'Salida (1)')).toBeEnabled()
  await button(page, 'Quitar No. 999999').click()
  await button(page, 'Salida (1)').click()
  await page.getByRole('radio', { name: 'Vendida' }).check()
  await button(page, 'Confirmar salida').click()
  await expect(page.getByText('Salida registrada: 1 pieza')).toBeVisible()
  expect(sql(`SELECT status FROM public.stock_pieces WHERE id = ${first}`)).toBe('sold')
})

test('scans in an open page lose what they said, and the work goes on', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/racks')
  await chooseRack(page, 'A14')
  await type(page, second)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
  const scans = page.getByRole('list', { name: 'Escaneadas' }).getByRole('listitem')
  await expect(scans).toHaveText([`✓ ${PRODUCT.code} ${no(second)} en A14`])

  // Nobody left the page: the next piece finds out.
  deny('editor')
  await type(page, third)
  await expect(page.getByRole('alertdialog')).toContainText(`¿Agregar ${no(third)} al rack A14?`)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
  await expect(scans).toHaveText([`✓ ${no(third)} en A14`, `✓ ${no(second)} en A14`])
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
  await expect(bar(page).getByRole('link', { name: 'Inventario' })).toHaveCount(0)

  // Given back, without reloading: the map has its contents again.
  clearOverrides()
  await leaveAndReturn(page)
  await expect(bar(page).getByRole('link', { name: 'Inventario' })).toBeVisible()
  await expect(scans.first()).toHaveText(`✓ ${no(third)} en A14`)
  await button(page, 'Cambiar').click()
  await expect(rackPicker(page)).toBeVisible()
  await expect(page.getByText('3 piezas en 4 racks de 2 áreas.')).toBeVisible()
})

test('a list of pieces on their way out keeps only the numbers', async ({ page, context }) => {
  await signInAs(context, 'editor')
  await page.goto('/racks?modo=salida')
  await type(page, first)
  const leaving = page.getByRole('list', { name: 'Etiquetas escaneadas' }).getByRole('listitem')
  await expect(leaving).toContainText([`${PRODUCT.code} ${no(first)}`])
  deny('editor')
  await leaveAndReturn(page)
  await expect(leaving).toContainText([no(first)])
  await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
  // Also what the browser keeps for the next time.
  await expect.poll(() => page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(PRODUCT.code)
  await button(page, 'Salida (1)').click()
  await page.getByRole('radio', { name: 'Vendida' }).check()
  await button(page, 'Confirmar salida').click()
  await expect(page.getByText('Salida registrada: 1 pieza')).toBeVisible()
})

test('racks are managed by name, and deleting one needs seeing that it is empty', async ({ page, context }) => {
  deny('admin')
  await signInAs(context, 'admin')
  await page.goto('/racks')
  await button(page, 'Editar rack B 35').click()
  await expect(page.getByText('Para eliminarlo hay que ver que está vacío')).toBeVisible()
  await expect(button(page, 'Eliminar rack')).toHaveCount(0)
  await page.getByLabel('Nombre del rack').fill('B36')
  await button(page, 'Guardar').click()
  await expect(button(page, 'Editar rack B36')).toBeVisible()
  await expect(page.getByText(/Vacío|conteo manual/)).toHaveCount(0)
})

test('each role, denied: no section with inventory in the bar, no dead end at the start', async ({ page, context }) => {
  const products = isStandalone() ? ['Productos'] : []
  for (const [role, start, links] of [
    ['super_admin', '/racks', ['Racks', 'Etiquetas QR', ...products]],
    ['admin', '/racks', ['Racks', 'Etiquetas QR', ...products]],
    ['editor', '/racks', ['Racks', 'Etiquetas QR']],
    ['quality_assurance', '/lista-inventario', []],
    ['approver', '/lista-inventario', []],
    ['viewer', '/lista-inventario', []],
  ] as [Role, string, string[]][]) {
    deny(role)
    await signInAs(context, role)
    await page.goto('/')
    await page.waitForURL(start)
    await expect(page.getByRole('heading', { level: 2 })).toBeVisible()
    await expect(bar(page).getByRole('link')).toHaveText(links)
    if (links.length === 0) await expect(page.getByText(`${NO_VIEW}.`)).toBeVisible()
  }
})

const failing = async (name: string, run: () => Promise<void>) => {
  const definition = sql(`SELECT pg_get_functiondef('public.${name}()'::regprocedure)`)
  const returns = sql(`SELECT pg_get_function_result('public.${name}()'::regprocedure)`)
  sql(`CREATE OR REPLACE FUNCTION public.${name}() RETURNS ${returns} LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
       AS $f$ BEGIN RAISE EXCEPTION 'synthetic'; END $f$`)
  try {
    await run()
  } finally {
    sql(definition)
  }
}

test('when the permission cannot be read: closed, said as a failure, and back by itself', async ({ page, context }: { page: Page; context: BrowserContext }) => {
  await signInAs(context, 'viewer')
  await openList(page)
  await failing('get_my_permissions', async () => {
    await leaveAndReturn(page)
    await expect(page.getByText('No se pudo comprobar tu acceso al inventario.')).toBeVisible()
    await expect(product(page)).toHaveCount(0)
    await page.reload()
    await expect(page.getByText('No se pudo comprobar tu permiso.')).toBeVisible()
    await expect(page.getByText(NO_VIEW)).toHaveCount(0)
    await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
  })
  await leaveAndReturn(page)
  await expect(page.getByRole('tab', { name: 'Piezas con QR' })).toBeVisible()
})

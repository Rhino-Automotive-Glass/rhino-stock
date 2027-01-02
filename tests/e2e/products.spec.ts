// The Productos screen. Only an installation with its own products (customer
// B) has it; on the Rhino replay and customer A it must not appear at all.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import {
  PRODUCT, asRole, clearOverrides, isStandalone, keepProducts, overridePermission, resetRacks, sql,
} from '../api/fixtures.ts'
import { labelOf } from '../api/session.ts'
import { chooseRack, signInAs } from './helpers.ts'
import { launchWithCamera } from './qr-video.ts'

const bar = (page: Page) => page.getByRole('navigation', { name: 'Principal' })
const list = (page: Page) => page.getByRole('region', { name: 'Lista de productos' })
const rows = (page: Page) => list(page).getByRole('listitem')
const rowOf = (page: Page, sku: string) =>
  rows(page).filter({ has: page.getByRole('button', { name: `Editar ${sku}`, exact: true }) })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => button(page, 'Guardar').click()
const field = (page: Page, name: 'Código' | 'Nombre' | 'Código de barras') =>
  dialog(page).getByLabel(name, { exact: true })

const stored = (sku: string) =>
  sql(`SELECT concat_ws('|', sku, name, coalesce(barcode, '-'), active) FROM public.stock_products WHERE upper(sku) = upper('${sku}')`)
const changes = (sku: string) =>
  sql(`SELECT count(*) FROM private.stock_product_changes WHERE upper(sku) = upper('${sku}')`)
const put = (sku: string, name = '', barcode: string | null = null) =>
  sql(`INSERT INTO public.stock_products (sku, name, barcode) VALUES ('${sku}', '${name}', ${barcode ? `'${barcode}'` : 'NULL'})`)

async function open(page: Page, context: BrowserContext, path = '/productos') {
  await signInAs(context, 'admin')
  await page.goto(path)
  await expect(list(page)).toHaveAttribute('aria-busy', 'false')
}

if (!isStandalone()) {
  test('no Productos here: not in the bar, not by its address, not for administrators', async ({ page, context }) => {
    for (const role of ['super_admin', 'admin', 'editor'] as const) {
      await signInAs(context, role)
      await page.goto('/racks')
      await expect(bar(page).getByRole('link', { name: 'Productos' })).toHaveCount(0)
      await page.goto('/productos')
      await expect(page.getByText('Los productos no se administran en esta instalación.')).toBeVisible()
      await expect(button(page, 'Agregar producto')).toHaveCount(0)
      await expect(page.getByText(PRODUCT.code)).toHaveCount(0)
    }
  })
} else {
  const restore = keepProducts()
  const reset = () => {
    clearOverrides()
    resetRacks()
    restore()
  }
  test.beforeEach(reset)
  test.afterAll(reset)

  for (const width of [390, 1280]) {
    test(`a product is added with the keyboard alone, ${width} px wide`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 800 })
      await open(page, context)
      await button(page, 'Agregar producto').focus()
      await page.keyboard.press('Enter')
      await expect(field(page, 'Código')).toBeFocused()
      await page.keyboard.type('000777')
      await page.keyboard.press('Tab')
      await page.keyboard.type('Parabrisas de prueba')
      await page.keyboard.press('Tab')
      await page.keyboard.type('0075012345678')
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toHaveCount(0)
      await expect(page.getByText('Se agregó 000777.')).toBeVisible()
      await expect(button(page, 'Agregar producto')).toBeFocused()
      await expect(rowOf(page, '000777')).toContainText('0075012345678')
      expect(stored('000777')).toBe('000777|Parabrisas de prueba|0075012345678|t')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing wider than the screen').toBe(true)

      // Escape closes, and asks first when something would be lost.
      await page.keyboard.press('Enter')
      await expect(field(page, 'Código')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(dialog(page)).toHaveCount(0)
      await expect(button(page, 'Agregar producto')).toBeFocused()
      await page.keyboard.press('Enter')
      await page.keyboard.type('X')
      const asked: string[] = []
      page.once('dialog', (question) => { asked.push(question.message()); question.dismiss() })
      await page.keyboard.press('Escape')
      await expect(field(page, 'Código')).toHaveValue('X')
      expect(asked).toEqual(['¿Cerrar sin guardar? Se pierde lo que escribiste.'])
    })
  }

  test('what is wrong is said beside its field, and nothing is saved', async ({ page, context }) => {
    put('Caso-1', 'Ya existe')
    put('Barras-1', 'Tiene el código de barras', '0001')
    await open(page, context)
    await button(page, 'Agregar producto').click()
    await save(page)
    await expect(field(page, 'Código')).toBeFocused()
    await expect(field(page, 'Código')).toHaveAccessibleDescription(/^Escribe el código del producto\./)
    await expect(dialog(page).getByRole('alert')).toHaveText('Revisa los datos marcados. No se guardó nada.')

    await field(page, 'Código').fill('cASO-1')
    await field(page, 'Código de barras').fill('0001')
    await save(page)
    await expect(field(page, 'Código')).toHaveAccessibleDescription(/^Ya existe el producto Caso-1\./)
    await expect(field(page, 'Código de barras')).toHaveAccessibleDescription(/^Ese código de barras ya es del producto Barras-1\./)
    await expect(field(page, 'Código')).toHaveValue('cASO-1')
    expect(changes('caso-1')).toBe('0')

    await button(page, 'Cerrar y ver ese producto').first().click()
    await expect(page).toHaveURL(/\?q=Caso-1$/)
    await expect(rows(page)).toHaveCount(1)
    await expect(page.getByRole('searchbox')).toHaveValue('Caso-1')
  })

  test('a double tap creates one product', async ({ page, context }) => {
    await open(page, context)
    let sent = 0
    await page.route('**/api/products', async (route) => { sent++; await route.continue() })
    await button(page, 'Agregar producto').click()
    await field(page, 'Código').fill('DOBLE-1')
    await button(page, 'Guardar').dblclick()
    await expect(page.getByText('Se agregó DOBLE-1.')).toBeVisible()
    expect([sent, changes('DOBLE-1')]).toEqual([1, '1'])
  })

  test('when the answer is lost, trying again does not do it twice', async ({ page, context }) => {
    await open(page, context)
    const lose = async (route: Route) => { await route.fetch(); await route.abort() }
    await page.route('**/api/products', lose, { times: 1 })
    await button(page, 'Agregar producto').click()
    await field(page, 'Código').fill('PERDIDO-1')
    await save(page)
    await expect(dialog(page).getByRole('alert')).toContainText('No sabemos si se guardó')
    expect(changes('PERDIDO-1')).toBe('1')
    await button(page, 'Reintentar').click()
    await expect(page.getByText('Se agregó PERDIDO-1.')).toBeVisible()
    expect(changes('PERDIDO-1')).toBe('1')
  })

  test('an edit shows the code as fixed, asks before clearing, and leaves the person where they were', async ({ page, context }) => {
    put('ED-1', 'Uno', '0100')
    put('ED-2', 'Dos')
    await open(page, context, '/productos?q=ED-&estado=activos')
    await button(page, 'Editar ED-1').click()
    await expect(dialog(page)).toContainText('No se puede cambiar')
    await expect(dialog(page).getByRole('textbox')).toHaveCount(2)

    await field(page, 'Nombre').fill('')
    await field(page, 'Código de barras').fill(' ')
    await save(page)
    const question = dialog(page).getByRole('group', { name: '¿Borrar el nombre y el código de barras de ED-1?' })
    await expect(question).toBeFocused()
    await expect(question.getByRole('listitem')).toHaveText(['Se borra: Uno', 'Se borra: 0100'])
    expect(stored('ED-1')).toBe('ED-1|Uno|0100|t')
    await button(page, 'No borrar').click()
    await field(page, 'Nombre').fill('Uno nuevo')
    await save(page)
    await expect(dialog(page).getByRole('group')).toHaveAccessibleName('¿Borrar el código de barras de ED-1?')
    await button(page, 'Sí, borrar y guardar').click()
    await expect(page.getByText('Se guardó ED-1.')).toBeVisible()
    await expect(button(page, 'Editar ED-1')).toBeFocused()
    await expect(page).toHaveURL(/\?q=ED-&estado=activos$/)
    await expect(rowOf(page, 'ED-1')).toContainText('Uno nuevo')
    await expect(rowOf(page, 'ED-1')).toContainText('No tiene')
    expect(stored('ED-1')).toBe('ED-1|Uno nuevo|-|t')
  })

  test('two people edit at once: the second sees the other change and decides', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 560 })
    put('STALE-1', 'Original', '0100')
    await open(page, context, '/productos?q=STALE')
    const other = (name: string, barcode: string) =>
      asRole('super_admin', `SELECT public.update_stock_product(gen_random_uuid(), (i ->> 'id')::uuid, i ->> 'version', '${name}', '${barcode}', true)
                             FROM jsonb_array_elements(public.list_stock_products('STALE-1', 'all', NULL, 1) -> 'items') i`)
    await button(page, 'Editar STALE-1').click()
    await field(page, 'Nombre').fill('El mío')
    other('El de otra persona', '0200')
    await save(page)
    const notice = dialog(page).getByRole('alert')
    await expect(notice).toContainText('Alguien cambió este producto')
    await expect(notice).toContainText('El de otra persona')
    await expect(notice).toBeInViewport({ ratio: 0.9 })
    expect(stored('STALE-1')).toBe('STALE-1|El de otra persona|0200|t')
    await expect(field(page, 'Nombre')).toHaveValue('El mío')
    await expect(field(page, 'Código de barras')).toHaveValue('0200')
    await button(page, 'Guardar lo mío').click()
    await expect(page.getByText('Se guardó STALE-1.')).toBeVisible()
    expect(stored('STALE-1')).toBe('STALE-1|El mío|0200|t')

    await button(page, 'Editar STALE-1').click()
    await field(page, 'Nombre').fill('Otra vez yo')
    other('Otra vez alguien', '0200')
    await save(page)
    await button(page, 'Usar los datos de ahora').click()
    await expect(field(page, 'Nombre')).toHaveValue('Otra vez alguien')
    await button(page, 'Cancelar').click()
    await expect(rowOf(page, 'STALE-1')).toContainText('Otra vez alguien')
    expect(stored('STALE-1')).toBe('STALE-1|Otra vez alguien|0200|t')
  })

  test('changes made before the new list arrives start from what was just saved', async ({ page, context }) => {
    put('SEGUIDO-1', 'Antes')
    put('SEGUIDO-2', 'Antes')
    await open(page, context, '/productos?q=SEGUIDO')
    let release = () => {}
    const held = new Promise<void>((done) => { release = done })
    await page.route('**/productos?**', async (route) => {
      await held
      await route.continue()
    })
    for (const sku of ['SEGUIDO-1', 'SEGUIDO-2']) {
      await button(page, `Editar ${sku}`).click()
      await field(page, 'Nombre').fill('Después')
      await save(page)
      await expect(page.getByText(`Se guardó ${sku}.`)).toBeVisible()
    }
    await expect(rowOf(page, 'SEGUIDO-1')).toContainText('Después')
    await expect(rowOf(page, 'SEGUIDO-2')).toContainText('Después')
    await button(page, 'Desactivar SEGUIDO-1').click()
    await button(page, 'Desactivar').click()
    await expect(rowOf(page, 'SEGUIDO-1')).toContainText('Inactivo')
    await expect(dialog(page)).toHaveCount(0)
    expect(stored('SEGUIDO-1')).toBe('SEGUIDO-1|Después|-|f')

    release()
    await expect(list(page)).toHaveAttribute('aria-busy', 'false')
    await expect(rowOf(page, 'SEGUIDO-1')).toContainText('Inactivo')
    await expect(rowOf(page, 'SEGUIDO-2')).toContainText('Después')
  })

  test('deactivating asks first; the row leaves the filter and the focus is not lost', async ({ page, context }) => {
    put('OFF-1', 'Se apaga')
    await open(page, context, '/productos?q=OFF-&estado=activos')
    await button(page, 'Desactivar OFF-1').click()
    await expect(dialog(page)).toContainText('Sus etiquetas ya impresas, sus piezas y su historial siguen funcionando igual.')
    await button(page, 'Cancelar').click()
    await expect(button(page, 'Desactivar OFF-1')).toBeFocused()
    expect(stored('OFF-1')).toMatch(/\|t$/)

    await button(page, 'Desactivar OFF-1').click()
    await button(page, 'Desactivar').click()
    await expect(page.getByText('Ningún producto coincide')).toBeVisible()
    await expect(list(page)).toBeFocused()
    expect(stored('OFF-1')).toMatch(/\|f$/)
    await page.getByRole('link', { name: 'Verlo en la lista' }).click()
    await expect(rowOf(page, 'OFF-1')).toContainText('Inactivo')
    await button(page, 'Reactivar OFF-1').click()
    await button(page, 'Reactivar').click()
    await expect(rowOf(page, 'OFF-1')).toContainText(/Activo/)
    expect(stored('OFF-1')).toMatch(/\|t$/)
  })

  test('search, filters and pages are in the address; Back returns to them', async ({ page, context }) => {
    sql(`INSERT INTO public.stock_products (sku, name, active)
         SELECT 'VOL-' || lpad(n::text, 5, '0'), 'Volumen ' || n, n % 2 = 0 FROM generate_series(1, 1100) n`)
    await open(page, context)
    await expect(page.locator('#buscar-producto'), 'the catalog is in the page once').toHaveCount(1)
    await page.getByRole('searchbox').fill('vol-')
    await page.keyboard.press('Enter')
    await expect(list(page)).toContainText('1,100 productos con esta búsqueda')
    await expect(page.getByRole('searchbox')).toBeFocused()
    await page.getByText('Inactivos', { exact: true }).click()
    await expect(list(page)).toContainText('550 productos')
    await expect(rows(page).first()).toContainText('VOL-00001')

    // While the next page comes, the one on the screen says so.
    await page.route('**/productos?**', async (route) => { await new Promise((done) => setTimeout(done, 600)); await route.continue() })
    await page.getByRole('link', { name: 'Página siguiente' }).click()
    await expect(list(page).getByRole('status')).toHaveText('Cargando productos…')
    await expect(rows(page).first()).toContainText('VOL-00101')
    await page.unroute('**/productos?**')
    await button(page, 'Editar VOL-00101').click()
    await field(page, 'Nombre').fill('Cambiado en la página 2')
    await save(page)
    await expect(rowOf(page, 'VOL-00101')).toContainText('Cambiado en la página 2')
    await expect(page).toHaveURL(/q=vol-&estado=inactivos&despues=VOL-00099$/)

    await page.goBack()
    await expect(rows(page).first()).toContainText('VOL-00001')
    await page.goBack()
    await expect(list(page)).toContainText('1,100 productos')
    await expect(page.getByRole('radio', { name: 'Todos' })).toBeChecked()
    await page.goBack()
    await expect(page.getByRole('searchbox')).toHaveValue('')
    await page.getByRole('searchbox').fill('no hay')
    await button(page, 'Buscar').click()
    await expect(list(page)).toContainText('Ningún producto coincide con lo que buscas.')
    await page.getByRole('link', { name: 'Ver todos los productos' }).click()
    await expect(page).toHaveURL(/\/productos$/)
  })

  test('an empty catalog and one that does not load say what to do', async ({ page, context }) => {
    const definition = sql(`SELECT pg_get_functiondef('public.list_stock_products(text,text,text,integer)'::regprocedure)`)
    const answerWith = (body: string) => sql(definition.replace(/AS \$function\$[\s\S]*\$function\$/, `AS $function$${body}$function$`)
      .replace(/LANGUAGE \w+/, 'LANGUAGE plpgsql'))
    try {
      answerWith(`BEGIN RETURN '{"items": [], "total": 0, "next_after": null}'::jsonb; END`)
      await open(page, context)
      await expect(list(page)).toContainText('Todavía no hay productos. Agrega el primero')
      answerWith(`BEGIN RAISE EXCEPTION 'synthetic'; END`)
      await page.reload()
      await expect(list(page).getByRole('alert')).toHaveText('No se pudieron cargar los productos.')
    } finally {
      sql(definition)
    }
    await button(page, 'Reintentar').click()
    await expect(rowOf(page, PRODUCT.code)).toBeVisible()
  })

  test('losing the permission while editing saves nothing and takes the catalog away', async ({ page, context }) => {
    put('PERM-1', 'Antes')
    await open(page, context, '/productos?q=PERM')
    await button(page, 'Editar PERM-1').click()
    await field(page, 'Nombre').fill('Después')
    overridePermission('admin', 'manage.products', false)
    await save(page)
    await expect(page.getByRole('alert').filter({ hasText: 'Tu cuenta no puede administrar los productos.' })).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByText('PERM-1')).toHaveCount(0)
    expect(stored('PERM-1')).toBe('PERM-1|Antes|-|t')
    await button(page, 'Recargar la página').click()
    await expect(bar(page).getByRole('link', { name: 'Productos' })).toHaveCount(0)
    await expect(page.getByText('Tu cuenta no puede administrar los productos.')).toBeVisible()
  })

  // What the browser does when the person goes to another tab or application, and returns.
  const setVisible = (page: Page, state: 'hidden' | 'visible') => page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)

  test('another account signs in while a form is open: neither sees or saves the other', async ({ page, context }) => {
    put('SHARED-1', 'Antes')
    await open(page, context, '/productos?q=SHARED')
    await button(page, 'Editar SHARED-1').click()
    await field(page, 'Nombre').fill('Secreto a medias')

    // Another manager: allowed, but not the person who wrote this.
    await signInAs(context, 'super_admin')
    await save(page)
    await expect(page.getByText('Cambió la sesión.')).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    expect(stored('SHARED-1')).toBe('SHARED-1|Antes|-|t')
    expect(await page.content()).not.toContain('Secreto a medias')
    // Nor a hidden copy: streamed HTML can stay in the page after React takes over.
    await expect(page.locator('#buscar-producto')).toHaveCount(0)
    expect(await page.locator('body').evaluate((body) =>
      [...body.querySelectorAll(':not(script)')].some((element) => element.textContent === 'SHARED-1'))).toBe(false)

    // Without pressing anything: leaving the tab hides it, returning asks.
    await signInAs(context, 'admin')
    await page.goto('/productos?q=SHARED')
    await button(page, 'Editar SHARED-1').click()
    await field(page, 'Nombre').fill('Otro secreto')
    await setVisible(page, 'hidden')
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByText('SHARED-1').filter({ visible: true })).toHaveCount(0)
    await signInAs(context, 'viewer')
    await setVisible(page, 'visible')
    await expect(page.getByText('Tu cuenta no puede administrar los productos.')).toBeVisible()
    expect(await page.content()).not.toContain('Otro secreto')
    expect(stored('SHARED-1')).toBe('SHARED-1|Antes|-|t')
  })

  test('the same person returns to what they were writing, also after losing the connection', async ({ page, context }) => {
    put('VUELVE-1', 'Antes')
    await open(page, context, '/productos?q=VUELVE')
    await button(page, 'Editar VUELVE-1').click()
    await field(page, 'Código de barras').fill('0099')
    await setVisible(page, 'hidden')
    await expect(dialog(page)).toHaveCount(0)
    await setVisible(page, 'visible')
    await expect(field(page, 'Código de barras')).toHaveValue('0099')
    await expect(field(page, 'Código de barras')).toBeFocused()

    await page.route('**/api/products/access', (route) => route.abort())
    await setVisible(page, 'hidden')
    await setVisible(page, 'visible')
    await expect(page.getByText('No se pudo comprobar tu sesión.')).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    await page.unroute('**/api/products/access')
    await button(page, 'Reintentar').click()
    await expect(field(page, 'Código de barras')).toHaveValue('0099')
    await save(page)
    await expect(page.getByText('Se guardó VUELVE-1.')).toBeVisible()
    expect(stored('VUELVE-1')).toBe('VUELVE-1|Antes|0099|t')
  })

  test('Back does not bring the catalog of the previous session', async ({ page, context }) => {
    put('ATRAS-1')
    await open(page, context, '/productos?q=ATRAS')
    await expect(rowOf(page, 'ATRAS-1')).toBeVisible()
    await bar(page).getByRole('link', { name: 'Racks' }).click()
    await page.waitForURL('/racks')
    // The same person: the list comes back, up to date.
    sql(`UPDATE public.stock_products SET name = 'Cambió mientras tanto' WHERE sku = 'ATRAS-1'`)
    await page.goBack()
    await expect(rowOf(page, 'ATRAS-1')).toContainText('Cambió mientras tanto')
    await bar(page).getByRole('link', { name: 'Racks' }).click()
    await page.waitForURL('/racks')

    await signInAs(context, 'viewer')
    const seen = await page.evaluate(() => {
      const found: string[] = []
      Object.assign(window, { found })
      new MutationObserver(() => {
        const row = [...document.querySelectorAll('li')].find((item) => item.textContent?.includes('ATRAS-1'))
        if (row?.checkVisibility()) found.push('visible')
      }).observe(document.body, { childList: true, subtree: true, attributes: true })
      return found
    })
    expect(seen).toEqual([])
    await page.goBack()
    await expect(page.getByText('Tu cuenta no puede administrar los productos.')).toBeVisible()
    await expect(page.getByText('ATRAS-1')).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { found: string[] }).found)).toEqual([])
  })

  test('who may: a denied administrator and an ungranted viewer see no section; a granted viewer sees only it', async ({ page, context }) => {
    overridePermission('super_admin', 'manage.products', false)
    for (const role of ['super_admin', 'viewer', 'norole'] as const) {
      await signInAs(context, role)
      await page.goto('/productos')
      await expect(page.getByText('Tu cuenta no puede administrar los productos.')).toBeVisible()
      await expect(bar(page).getByRole('link', { name: 'Productos' })).toHaveCount(0)
      await expect(button(page, 'Agregar producto')).toHaveCount(0)
    }
    overridePermission('viewer', 'manage.products', true)
    await signInAs(context, 'viewer')
    await page.goto('/productos')
    await expect(bar(page).getByRole('link')).toHaveText(['Inventario', 'Productos'])
    await expect(button(page, 'Agregar producto')).toBeVisible()
    await context.clearCookies()
    await page.goto('/productos')
    await page.waitForURL(/\/login/)
  })

  test('from a new product to its label, its rack, and what stays when it is deactivated', async ({ page, context }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => { window.print = () => {} })
    await open(page, context)
    await button(page, 'Agregar producto').click()
    await field(page, 'Código').fill('000RUTA')
    await field(page, 'Nombre').fill('Medallón de ruta')
    await save(page)
    await expect(page.getByText('Se agregó 000RUTA.')).toBeVisible()

    const search = async () => {
      await page.goto('/etiquetas')
      await page.getByRole('button', { name: 'Imprimir etiquetas nuevas', exact: true }).click()
      await page.getByLabel('Producto').fill('000RU')
    }
    await search()
    await page.getByRole('option', { name: /000RUTA/ }).click()
    await button(page, 'Imprimir').click()
    await page.waitForURL(/\/etiquetas\/imprimir/)
    await expect(page.getByTestId('label')).toContainText('000RUTA')
    const id = Number(sql('SELECT id FROM public.stock_pieces'))

    await launchWithCamera([[labelOf(id), 3]], async (camera) => {
      await signInAs(camera, 'editor')
      const phone = await camera.newPage()
      await phone.goto('/')
      await chooseRack(phone, 'A14')
      await button(phone, 'Empezar a escanear').click()
      await expect(phone.getByRole('alertdialog')).toContainText(`¿Agregar 000RUTA No. ${formatPieceNumber(id)} al rack A14?`)
      await phone.getByRole('alertdialog').getByRole('button', { name: 'Sí', exact: true }).click()
      await expect(phone.getByRole('list', { name: 'Escaneadas' }).getByRole('listitem')).toHaveText([/✓.*A14/])
    })

    const inventory = () => sql(`SELECT md5(concat(
      (SELECT string_agg(to_jsonb(p)::text, ',' ORDER BY id) FROM public.stock_pieces p),
      (SELECT string_agg(to_jsonb(e)::text, ',' ORDER BY id) FROM public.stock_piece_events e),
      (SELECT string_agg(to_jsonb(c)::text, ',' ORDER BY id) FROM public.product_stock c)))`)
    const before = inventory()
    await page.goto('/productos?q=000RUTA')
    await button(page, 'Editar 000RUTA').click()
    await field(page, 'Nombre').fill('Otro nombre')
    await save(page)
    await expect(page.getByText('Se guardó 000RUTA.')).toBeVisible()
    await button(page, 'Desactivar 000RUTA').click()
    await button(page, 'Desactivar').click()
    await expect(rowOf(page, '000RUTA')).toContainText('Inactivo')
    expect(inventory(), 'pieces, history and counts are the same').toBe(before)

    await page.goto(`/p/${id}`)
    await expect(page.getByRole('heading', { name: '000RUTA' })).toBeVisible()
    await expect(page.getByTestId('status')).toHaveText('En rack A14')
    await expect(page.getByRole('main')).toContainText('Etiqueta impresa')
    await search()
    await expect(page.getByText(/No se encontr|Ningún producto|Sin resultados/)).toBeVisible()
    await expect(page.getByRole('option')).toHaveCount(0)

    await page.goto('/productos?q=000RUTA')
    await button(page, 'Reactivar 000RUTA').click()
    await button(page, 'Reactivar').click()
    await expect(rowOf(page, '000RUTA')).toContainText(/Activo/)
    await search()
    await expect(page.getByRole('option', { name: /000RUTA/ })).toBeVisible()
  })
}

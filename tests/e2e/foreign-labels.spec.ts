import { expect, test, type Page } from '@playwright/test'
import { FOREIGN_LABEL_MESSAGE } from '../../src/app/lib/pieces/scan-messages.ts'
import { LEGACY_RHINO_STOCK_ORIGIN } from '../../src/app/lib/deployment/installation.ts'
import { asRole, printLabels, sql } from '../api/fixtures.ts'
import { instance, labelOf } from '../api/session.ts'
import { chooseRack, signInAs } from './helpers.ts'
import { launchWithCamera } from './qr-video.ts'

// A label printed by another installation can carry the same number as one of
// ours: each customer's pieces start at 1. The scanner refuses it before any
// request, so nothing is looked up or changed. Synthetic codes only; no test
// opens or follows them.
const rhino = instance.installation.customerId === 'rhino'
const port = instance.port === 3202 ? 3201 : 3202
const OTHER_INSTALLATIONS = [
  `http://localhost:${port}`, // the other test installation, same computer
  'https://stock.otro-cliente.example',
  `${LEGACY_RHINO_STOCK_ORIGIN}.otro-cliente.example`, // a look-alike host
  'http://stock.app.rhinoautoglass.mx', // Rhino's host, over http
]

const alert = (page: Page) => page.getByRole('alertdialog')
const scans = (page: Page) => page.getByRole('list', { name: 'Escaneadas' }).getByRole('listitem')
/** Everything a scan could change. */
const snapshot = () =>
  sql(`SELECT md5(coalesce((SELECT string_agg(row_to_json(p)::text, ',' ORDER BY id) FROM public.stock_pieces p), '') || '|' ||
    coalesce((SELECT string_agg(row_to_json(e)::text, ',' ORDER BY id) FROM public.stock_piece_events e), '') || '|' ||
    coalesce((SELECT string_agg(row_to_json(s)::text, ',' ORDER BY id) FROM public.product_stock s), ''))`)

async function scanning(page: Page) {
  await page.goto('/')
  await chooseRack(page, 'A14')
  await page.getByRole('button', { name: 'Empezar a escanear' }).click()
}

test.beforeEach(() => { sql('TRUNCATE public.stock_pieces, public.stock_piece_events') })

for (const origin of OTHER_INSTALLATIONS) {
  test(`another installation's label with one of our numbers is refused: ${origin}`, async () => {
    const [id] = printLabels(1)
    const before = snapshot()
    await launchWithCamera([[`${origin}/p/${id}`, 3]], async (context) => {
      const pieceRequests: string[] = []
      context.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/pieces')) pieceRequests.push(request.url())
      })
      await signInAs(context, 'editor')
      const page = await context.newPage()
      await scanning(page)
      await expect(alert(page)).toContainText(FOREIGN_LABEL_MESSAGE)
      await alert(page).getByRole('button', { name: 'Entendido' }).click()
      await expect(scans(page)).toHaveCount(0)
      expect(pieceRequests).toEqual([])
    })
    expect(snapshot()).toBe(before)
  })
}

test(`a printed Rhino label (${LEGACY_RHINO_STOCK_ORIGIN}/p/<n>) ${rhino ? 'is ours' : 'belongs to another installation'}`, async () => {
  const [id] = printLabels(1)
  const before = snapshot()
  await launchWithCamera([[`${LEGACY_RHINO_STOCK_ORIGIN}/p/${id}`, 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await scanning(page)
    if (rhino) {
      // Labels already stuck on Rhino's glass keep working.
      await alert(page).getByRole('button', { name: 'Sí', exact: true }).click()
      await expect(scans(page).first()).toHaveText(/✓/)
    } else {
      await expect(alert(page)).toContainText(FOREIGN_LABEL_MESSAGE)
      await alert(page).getByRole('button', { name: 'Entendido' }).click()
      await expect(scans(page)).toHaveCount(0)
    }
  })
  if (rhino) expect(sql(`SELECT concat_ws('@', status, ubicacion) FROM public.stock_pieces WHERE id = ${id}`)).toBe('in_rack@A14')
  else expect(snapshot()).toBe(before)
})

test('our own label still goes in, after a refused one', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[`https://stock.otro-cliente.example/p/${id}`, 3], [null, 2], [labelOf(id), 3], [null, 30]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await scanning(page)
    await expect(alert(page)).toContainText(FOREIGN_LABEL_MESSAGE)
    await alert(page).getByRole('button', { name: 'Entendido' }).click()
    await alert(page).getByRole('button', { name: 'Sí', exact: true }).click({ timeout: 15_000 })
    await expect(scans(page).first()).toHaveText(/✓/)
  })
  expect(sql(`SELECT concat_ws('@', status, ubicacion) FROM public.stock_pieces WHERE id = ${id}`)).toBe('in_rack@A14')
})

test('scanning out refuses another installation\'s label too', async () => {
  const [id] = printLabels(1)
  asRole('admin', `SELECT public.scan_stock_piece_in(${id}, 'A14', gen_random_uuid())`)
  const before = snapshot()
  await launchWithCamera([[`https://stock.otro-cliente.example/p/${id}`, 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await page.goto('/')
    await page.getByRole('link', { name: 'Salida' }).click()
    await page.getByRole('radio', { name: 'Vendida' }).check()
    await page.getByRole('button', { name: 'Empezar a escanear' }).click()
    await expect(alert(page)).toContainText(FOREIGN_LABEL_MESSAGE)
    await expect(page.getByRole('list', { name: 'Por salir' }).getByRole('listitem')).toHaveCount(0)
  })
  expect(snapshot()).toBe(before)
})

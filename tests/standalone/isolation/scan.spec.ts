import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { stackInstance, type TestInstance } from '../../app/instance.ts'
import { labelUrl } from '../../../src/app/lib/pieces/qr.ts'
import { FOREIGN_LABEL_MESSAGE } from '../../../src/app/lib/pieces/scan-messages.ts'
import { chooseRack, signInAs } from '../../e2e/helpers.ts'
import { launchWithCamera } from '../../e2e/qr-video.ts'

// Both apps are running. Piece 1 and piece 2 exist in both databases, with
// other products. A label of one installation, scanned in the other's app, is
// refused in the browser: no request for a piece, and neither database
// changes. Synthetic labels only, shown to a fake camera.
const A = stackInstance('tests/standalone/customer-a')
const B = stackInstance('tests/standalone/customer-b')

const fingerprint = (on: TestInstance) =>
  execFileSync('psql', [on.supabase.dbUrl, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', `SELECT md5(concat_ws('|',
    (SELECT string_agg(row_to_json(p)::text, ',' ORDER BY id) FROM public.stock_pieces p),
    (SELECT string_agg(row_to_json(e)::text, ',' ORDER BY id) FROM public.stock_piece_events e),
    (SELECT string_agg(row_to_json(s)::text, ',' ORDER BY id) FROM public.product_stock s)))`], {
    encoding: 'utf8', env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' },
  }).trim()

const alert = (page: Page) => page.getByRole('alertdialog')

const cases: [string, TestInstance, string][] = [
  ['B\'s label for piece 2, in A\'s app', A, labelUrl(2, B.installation)],
  ['A\'s label for piece 1, in B\'s app', B, labelUrl(1, A.installation)],
  ['a printed Rhino label for piece 1, in A\'s app (Rhino-compatible products, not Rhino)', A, 'https://stock.app.rhinoautoglass.mx/p/1'],
  ['a printed Rhino label for piece 1, in B\'s app', B, 'https://stock.app.rhinoautoglass.mx/p/1'],
]

for (const [name, app, code] of cases) {
  test(`refused, and nothing changes in either database: ${name}`, async () => {
    const before = [fingerprint(A), fingerprint(B)]
    await launchWithCamera([[code, 3]], async (context) => {
      const pieceRequests: string[] = []
      context.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/pieces')) pieceRequests.push(r.url()) })
      // Signed in to both, as one browser on localhost would be.
      await signInAs(context, 'editor', A)
      await signInAs(context, 'editor', B, { keep: true })
      const page = await context.newPage()
      await page.goto(`${app.appOrigin}/`)
      await chooseRack(page, 'A14')
      await page.getByRole('button', { name: 'Empezar a escanear' }).click()
      await expect(alert(page)).toContainText(FOREIGN_LABEL_MESSAGE)
      await alert(page).getByRole('button', { name: 'Entendido' }).click()
      await expect(page.getByRole('list', { name: 'Escaneadas' }).getByRole('listitem')).toHaveCount(0)
      expect(pieceRequests).toEqual([])
    })
    expect([fingerprint(A), fingerprint(B)]).toEqual(before)
  })
}

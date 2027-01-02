import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import QRCode from 'qrcode'
import { labelSvg } from './label-svg.ts'

// qrcode's browser entry is used when generating the dialog preview.
const browserQR: typeof QRCode = createRequire(import.meta.url)('qrcode/lib/browser')

test('label previews match the existing printed QR for each piece and installation', async () => {
  const options = { type: 'svg', errorCorrectionLevel: 'Q', margin: 4 } as const
  for (const stockOrigin of ['https://stock.app.rhinoautoglass.mx', 'http://localhost:3201']) {
    const first = await labelSvg(123, { stockOrigin })
    const second = await labelSvg(124, { stockOrigin })
    assert.notEqual(first, second)
    for (const [id, svg] of [[123, first], [124, second]] as const) {
      const url = `${stockOrigin}/p/${id}`
      assert.equal(svg, await QRCode.toString(url, options))
      assert.equal(svg, await browserQR.toString(url, options))
    }
  }
})

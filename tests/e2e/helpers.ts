import type { BrowserContext, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import { PRODUCT, signInCookies, type Role } from '../api/session.ts'

export async function signInAs(context: BrowserContext, role: Role) {
  const cookies = await signInCookies(role)
  await context.clearCookies()
  await context.addCookies(
    cookies.map(({ name, value }) => ({ name, value: encodeURIComponent(value), url: 'http://localhost:3100' }))
  )
}

/** The real search asks Rhino Code in production; tests answer with the local product. */
export const stubProductSearch = (page: Page) =>
  page.route('**/api/inventory/search?*', (route) =>
    route.fulfill({
      json: { results: [{ id: PRODUCT.id, code: PRODUCT.code, description: 'Quemacocos de prueba', verified: true }] },
    })
  )

prepareZXingModule({
  overrides: { wasmBinary: readFileSync('node_modules/zxing-wasm/dist/reader/zxing_reader.wasm').buffer as ArrayBuffer },
})

/** The text of every QR code in a screenshot. */
export async function readQrCodes(png: Buffer): Promise<string[]> {
  const codes = await readBarcodes(new Uint8Array(png), { formats: ['QRCode'], maxNumberOfSymbols: 255 })
  return codes.map(({ text }) => text)
}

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

/** Remembers every note the page plays. Returns their pitches so far. */
export async function listen(context: BrowserContext) {
  await context.addInitScript(() => {
    const create = AudioContext.prototype.createOscillator
    const notes: OscillatorNode[] = []
    Object.assign(window, { notes })
    AudioContext.prototype.createOscillator = function () {
      const note = create.call(this)
      notes.push(note)
      return note
    }
  })
  return (page: Page) => page.evaluate(() =>
    (window as unknown as { notes: OscillatorNode[] }).notes.map((note) => note.frequency.value))
}

/**
 * Records what the page plays instead of sending it to the speaker. Returns the
 * samples of everything played since the last call, at 44100 per second.
 */
export async function record(context: BrowserContext) {
  await context.addInitScript(() => {
    const tape = () => new OfflineAudioContext(1, 44_100, 44_100)
    let current = tape()
    Object.assign(window, {
      AudioContext: class {
        currentTime = 0
        get destination() { return current.destination }
        resume = async () => {}
        createOscillator = () => current.createOscillator()
        createGain = () => current.createGain()
      },
      takeTape: async () => {
        const full = current
        current = tape()
        return [...(await full.startRendering()).getChannelData(0)]
      },
    })
  })
  return (page: Page) => page.evaluate(() => (window as unknown as { takeTape: () => Promise<number[]> }).takeTape())
}

/** The loudest tenth of a second: 1 is all a speaker can do. */
export function loudness(samples: number[], window = 4410) {
  let loudest = 0
  for (let start = 0; start + window <= samples.length; start += window / 10) {
    const part = samples.slice(start, start + window)
    loudest = Math.max(loudest, Math.sqrt(part.reduce((sum, sample) => sum + sample ** 2, 0) / window))
  }
  return loudest
}

import { chromium, type BrowserContext } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'

const WIDTH = 480
const HEIGHT = 360
const FPS = 10

/** One QR code on a white wall, or just the wall. */
function frame(text: string | null): Buffer {
  const pixels = Buffer.alloc((WIDTH * HEIGHT * 3) / 2, 128)
  pixels.fill(235, 0, WIDTH * HEIGHT)
  if (text !== null) {
    const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'Q' }).modules
    const scale = 6
    const left = Math.floor((WIDTH - size * scale) / 2)
    const top = Math.floor((HEIGHT - size * scale) / 2)
    for (let y = 0; y < size * scale; y++) {
      for (let x = 0; x < size * scale; x++) {
        if (data[Math.floor(y / scale) * size + Math.floor(x / scale)]) {
          pixels[(top + y) * WIDTH + left + x] = 16
        }
      }
    }
  }
  return Buffer.concat([Buffer.from('FRAME\n'), pixels])
}

/**
 * Chrome with a video as its camera. Each scene is [text in view, or null, and
 * for how many seconds]; the video starts over when it ends.
 */
export async function launchWithCamera(
  scenes: [string | null, number][],
  run: (context: BrowserContext) => Promise<void>
) {
  const folder = mkdtempSync(join(tmpdir(), 'qr-video-'))
  const file = join(folder, 'camera.y4m')
  writeFileSync(file, Buffer.concat([
    Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F${FPS}:1 Ip A1:1 C420mpeg2\n`),
    ...scenes.flatMap(([text, seconds]) => Array<Buffer>(Math.round(seconds * FPS)).fill(frame(text))),
  ]))

  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-video-capture=${file}`,
    ],
  })
  try {
    const context = await browser.newContext({
      baseURL: 'http://localhost:3100', locale: 'es-MX', timezoneId: 'America/Mexico_City',
      viewport: { width: 390, height: 844 },
    })
    await run(context)
  } finally {
    await browser.close()
    rmSync(folder, { recursive: true })
  }
}

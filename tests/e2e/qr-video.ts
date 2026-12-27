import { chromium, type BrowserContext } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { APP } from '../api/session.ts'

const FPS = 10

/** Where the centre of a code is, as a part of the picture: 0.5, 0.5 is the middle. */
interface Placed { text: string; x: number; y: number }
type Scene = string | null | Placed[]

/** QR codes on a white wall, or just the wall. */
function frame(scene: Scene, { width, height }: { width: number; height: number }): Buffer {
  const pixels = Buffer.alloc((width * height * 3) / 2, 128)
  pixels.fill(235, 0, width * height)
  const codes = typeof scene === 'string' ? [{ text: scene, x: 0.5, y: 0.5 }] : scene ?? []
  for (const code of codes) {
    const { size, data } = QRCode.create(code.text, { errorCorrectionLevel: 'Q' }).modules
    const scale = 6
    const left = Math.floor(width * code.x - (size * scale) / 2)
    const top = Math.floor(height * code.y - (size * scale) / 2)
    for (let y = 0; y < size * scale; y++) {
      for (let x = 0; x < size * scale; x++) {
        if (data[Math.floor(y / scale) * size + Math.floor(x / scale)]) {
          pixels[(top + y) * width + left + x] = 16
        }
      }
    }
  }
  return Buffer.concat([Buffer.from('FRAME\n'), pixels])
}

/**
 * Chrome with a video as its camera. Each scene is [what is in view, and for how
 * many seconds]; the video starts over when it ends.
 */
export async function launchWithCamera(
  scenes: [Scene, number][],
  run: (context: BrowserContext) => Promise<void>,
  size = { width: 480, height: 360 }
) {
  const folder = mkdtempSync(join(tmpdir(), 'qr-video-'))
  const file = join(folder, 'camera.y4m')
  writeFileSync(file, Buffer.concat([
    Buffer.from(`YUV4MPEG2 W${size.width} H${size.height} F${FPS}:1 Ip A1:1 C420mpeg2\n`),
    ...scenes.flatMap(([scene, seconds]) => Array<Buffer>(Math.round(seconds * FPS)).fill(frame(scene, size))),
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
      baseURL: APP, locale: 'es-MX', timezoneId: 'America/Mexico_City',
      viewport: { width: 390, height: 844 },
    })
    await run(context)
  } finally {
    await browser.close()
    rmSync(folder, { recursive: true })
  }
}

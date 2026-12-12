// Puts the QR reader in public/, so phones load it from this app and not from a
// CDN. Runs before dev and build; the copy is not committed. Taken from the
// zxing-wasm that barcode-detector itself uses: the two must be the same version.
import { copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const fromDetector = createRequire(require.resolve('barcode-detector/ponyfill'))

copyFileSync(
  fromDetector.resolve('zxing-wasm/reader/zxing_reader.wasm'),
  new URL('../public/zxing_reader.wasm', import.meta.url)
)

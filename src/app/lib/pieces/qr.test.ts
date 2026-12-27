import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatPieceNumber, parseScannedPiece, parseTypedPiece, pieceUrl } from './labels.ts'
import { labelUrl, readScannedCode } from './qr.ts'

// Synthetic installations: what resolveStockInstallation gives for each.
const A = { stockOrigin: 'http://localhost:3201', scanOrigins: ['http://localhost:3201'] }
const B = { stockOrigin: 'http://localhost:3202', scanOrigins: ['http://localhost:3202'] }
const HOSTED = { stockOrigin: 'https://stock.apps.customer-a.example', scanOrigins: ['https://stock.apps.customer-a.example'] }
const RHINO = { stockOrigin: 'https://stock.app.rhinoautoglass.mx', scanOrigins: ['https://stock.app.rhinoautoglass.mx'] }
const RHINO_MOVED = { stockOrigin: 'https://stock.example-rhino.mx', scanOrigins: ['https://stock.example-rhino.mx', 'https://stock.app.rhinoautoglass.mx'] }

const piece = (pieceId: number) => ({ kind: 'piece', pieceId })

test('a new label holds the installation’s own Stock origin', () => {
  assert.equal(labelUrl(123, A), 'http://localhost:3201/p/123')
  assert.equal(labelUrl(123, HOSTED), 'https://stock.apps.customer-a.example/p/123')
  for (const bad of [0, -1, 1.5, Number.NaN, 1e15, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => labelUrl(bad, A), String(bad))
})

test('Rhino’s labels are byte for byte what labels.ts has always printed', () => {
  for (const id of [1, 123, 999999, 1234567, 999_999_999_999_999]) {
    assert.equal(labelUrl(id, RHINO), pieceUrl(id))
    assert.deepEqual(readScannedCode(pieceUrl(id), RHINO), piece(id))
    assert.equal(parseScannedPiece(labelUrl(id, RHINO)), id)
  }
})

test('each installation reads its own labels', () => {
  assert.deepEqual(readScannedCode(labelUrl(7, A), A), piece(7))
  assert.deepEqual(readScannedCode(labelUrl(7, B), B), piece(7))
})

test('the same piece number on another installation’s label is foreign, never a piece', () => {
  assert.deepEqual(readScannedCode(labelUrl(7, B), A), { kind: 'foreign' })
  assert.deepEqual(readScannedCode(labelUrl(7, A), B), { kind: 'foreign' })
  assert.deepEqual(readScannedCode(labelUrl(7, HOSTED), A), { kind: 'foreign' })
})

test('legacy Rhino labels open pieces for Rhino alone', () => {
  const legacy = 'https://stock.app.rhinoautoglass.mx/p/123'
  assert.deepEqual(readScannedCode(legacy, RHINO), piece(123))
  assert.deepEqual(readScannedCode(legacy, RHINO_MOVED), piece(123))
  assert.deepEqual(readScannedCode('https://stock.example-rhino.mx/p/123', RHINO_MOVED), piece(123))
  for (const other of [A, B, HOSTED]) assert.deepEqual(readScannedCode(legacy, other), { kind: 'foreign' })
})

test('look-alike hosts and schemes are foreign', () => {
  for (const text of [
    'http://stock.app.rhinoautoglass.mx/p/123',
    'https://stock.app.rhinoautoglass.mx.evil.example/p/123',
    'https://evil.example/p/123',
    'https://stock.app.rhinoautoglass.mx:8443/p/123',
    'http://localhost:3203/p/123',
    'http://127.0.0.1:3201/p/123',
    'https://evil.example/p/000123',
  ]) {
    assert.deepEqual(readScannedCode(text, RHINO), { kind: 'foreign' }, text)
  }
  assert.deepEqual(readScannedCode('http://127.0.0.1:3201/p/5', A), { kind: 'foreign' })
})

test('our origin written another way is not a label, as before', () => {
  for (const text of [
    'https://stock.app.rhinoautoglass.mx/p/0123',
    'https://stock.app.rhinoautoglass.mx/p/123/',
    'https://STOCK.app.rhinoautoglass.mx/p/123',
    'https://stock.app.rhinoautoglass.mx/p/123?x=1',
    'https://stock.app.rhinoautoglass.mx/p/123#x',
    'https://stock.app.rhinoautoglass.mx/p/',
    'https://stock.app.rhinoautoglass.mx/p/0',
    'https://stock.app.rhinoautoglass.mx/p/1234567890123456',
    'https://stock.app.rhinoautoglass.mx/pieza/123',
    ' https://stock.app.rhinoautoglass.mx/p/123',
  ]) {
    assert.deepEqual(readScannedCode(text, RHINO), { kind: 'unknown' }, text)
    assert.equal(parseScannedPiece(text), null, text)
  }
})

test('other codes are unknown', () => {
  for (const text of ['', '123', 'RQ00003GT', 'No. 000123', 'mailto:x@example.test', 'https://example.test/', 'WIFI:S:x;;']) {
    assert.deepEqual(readScannedCode(text, A), { kind: 'unknown' }, text)
  }
})

test('typed numbers keep their rules: leading zeros and "No."', () => {
  // Unchanged by the installation: manual entry never reads an origin.
  for (const typed of ['123', '000123', 'No. 000123', 'no.123']) assert.equal(parseTypedPiece(typed), 123, typed)
  assert.equal(formatPieceNumber(42), '000042')
})

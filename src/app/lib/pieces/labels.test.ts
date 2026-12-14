import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatPieceNumber,
  normalizeRack,
  parseRacks,
  parseScannedPiece,
  parseTypedPiece,
  pieceUrl,
} from './labels.ts'

test('the QR holds the address of the piece', () => {
  assert.equal(pieceUrl(123), 'https://stock.app.rhinoautoglass.mx/p/123')
  assert.equal(parseScannedPiece(pieceUrl(123)), 123)
})

test('piece numbers are shown with six digits, or more when needed', () => {
  assert.equal(formatPieceNumber(123), '000123')
  assert.equal(formatPieceNumber(1234567), '1234567')
})

test('other QR codes are not pieces', () => {
  const others = [
    '123',
    '',
    'https://example.com/p/123',
    'https://stock.app.rhinoautoglass.mx.example.com/p/123',
    pieceUrl(123) + '/x',
    'https://stock.app.rhinoautoglass.mx/p/0',
    'https://stock.app.rhinoautoglass.mx/p/99999999999999999999',
  ]
  for (const other of others) assert.equal(parseScannedPiece(other), null, other)
})

test('a number can be typed the way the label shows it', () => {
  for (const typed of ['123', ' 000123 ', 'No. 000123', 'no 123']) {
    assert.equal(parseTypedPiece(typed), 123, typed)
  }
  for (const typed of ['RQ00003GT', '', '0', '12 34', '-5']) {
    assert.equal(parseTypedPiece(typed), null, typed)
  }
})

test('rack names are tidied the way the database does it', () => {
  assert.equal(normalizeRack(' a  14 '), 'A 14')
  assert.equal(normalizeRack('b35'), 'B35')
  assert.equal(normalizeRack('x'.repeat(40)), 'X'.repeat(40))
  assert.equal(normalizeRack('x'.repeat(41)), null)
  assert.equal(normalizeRack('   '), null)
})

test('several racks can be typed at once, separated by commas', () => {
  assert.deepEqual(parseRacks(' a15, A16 ,b  35'), ['A15', 'A16', 'B 35'])
  assert.deepEqual(parseRacks('a15,,A15,\na16,'), ['A15', 'A16'], 'no empty ones, and none twice')
  assert.deepEqual(parseRacks(' , '), [])
  assert.equal(parseRacks(`A15, ${'x'.repeat(41)}`), null, 'one that is too long refuses them all')
})

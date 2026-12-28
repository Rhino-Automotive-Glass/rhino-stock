import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Product, ProductLimits } from '../../../types/products.ts'
import { clearedFields, describeFieldError, isChanged, isStorable, keepTyped, trimSpaces } from './values.ts'

const product = (over: Partial<Product> = {}): Product => ({
  id: 'p1', sku: '000777', name: 'Parabrisas', barcode: '0750', active: true, created_at: '', updated_at: '', version: 'v1', ...over,
})

test('only ordinary spaces at the ends are removed, as in the database', () => {
  assert.equal(trimSpaces('  000 1  '), '000 1')
  assert.equal(trimSpaces('\u00a0A\t'), '\u00a0A\t')
  assert.equal(trimSpaces('   '), '')
})

test('text PostgreSQL cannot store is recognised', () => {
  assert.ok(isStorable('Medallón 👍 \t'))
  assert.equal(isStorable('A\0B'), false)
  assert.equal(isStorable('A\ud800'), false)
})

test('clearing is losing a value the product has', () => {
  assert.deepEqual(clearedFields(product(), { name: ' ', barcode: '' }), ['name', 'barcode'])
  assert.deepEqual(clearedFields(product(), { name: 'Otro', barcode: '1' }), [])
  assert.deepEqual(clearedFields(product({ name: '', barcode: null }), { name: '', barcode: '' }), [])
})

test('spaces around a value are not a change; zeros are', () => {
  assert.equal(isChanged(product(), { name: ' Parabrisas ', barcode: '0750' }), false)
  assert.equal(isChanged(product({ barcode: null }), { name: 'Parabrisas', barcode: ' ' }), false)
  assert.equal(isChanged(product(), { name: 'Parabrisas', barcode: '750' }), true)
})

test("after somebody else's change, only what this person wrote is kept", () => {
  const current = product({ name: 'Cambiado por otra persona', barcode: '0999', version: 'v2' })
  assert.deepEqual(keepTyped(product(), { name: 'Parabrisas', barcode: '0111' }, current),
    { name: 'Cambiado por otra persona', barcode: '0111' })
  assert.deepEqual(keepTyped(product(), { name: 'Mío', barcode: '0750' }, product({ barcode: null })), { name: 'Mío', barcode: '' })
})

test('field errors say what to do', () => {
  const limits = { sku_length: 64, name_length: 300, barcode_length: 64 } as ProductLimits
  const say = (field: string, code: string, sku?: string) => describeFieldError({ field, code, sku }, limits)
  assert.equal(say('sku', 'required'), 'Escribe el código del producto.')
  assert.equal(say('name', 'too_long'), 'Escribe hasta 300 caracteres.')
  assert.equal(say('barcode', 'too_long'), 'Escribe hasta 64 caracteres.')
  assert.match(say('sku', 'taken', 'Ab-1'), /Ya existe el producto Ab-1/)
  assert.match(say('barcode', 'taken', '000123'), /ya es del producto 000123/)
  assert.match(say('barcode', 'invalid_characters'), /caracteres que no se ven/)
  assert.equal(say('name', 'something_new'), 'Revisa este dato.')
})

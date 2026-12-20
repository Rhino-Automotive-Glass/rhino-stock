import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupLabels, parseLabelSearch, pieceOrCodePrefix } from './label-lists.ts'

test('digits are a label number or the start of a product code; "No." means the number only', () => {
  assert.deepEqual(parseLabelSearch('123'), { number: 123, codePrefix: '123' })
  assert.deepEqual(parseLabelSearch(' 000123 '), { number: 123, codePrefix: '000123' }, 'zeros kept for codes')
  assert.deepEqual(parseLabelSearch('0'), { number: null, codePrefix: '0' }, 'there is no label 0, but codes can start with 0')
  assert.deepEqual(parseLabelSearch('1234567890123456'), { number: null, codePrefix: '1234567890123456' })
  assert.deepEqual(parseLabelSearch('No. 000123'), { number: 123 })
  assert.deepEqual(parseLabelSearch('no 7'), { number: 7 })
  assert.deepEqual(parseLabelSearch('No. 0'), { code: 'NO. 0' })
  assert.deepEqual(parseLabelSearch(' rq0000 '), { code: 'RQ0000' })
  assert.deepEqual(parseLabelSearch('12-A'), { code: '12-A' })
  assert.equal(parseLabelSearch('   '), null)
  assert.equal(parseLabelSearch(''), null)
})

test('digits search the piece and the codes that start with them, in one filter', () => {
  assert.equal(pieceOrCodePrefix({ number: 123, codePrefix: '000123' }), 'id.eq.123,etiquetado.ilike.000123*')
  assert.equal(pieceOrCodePrefix({ number: null, codePrefix: '0' }), 'etiquetado.ilike.0*')
  assert.throws(() => pieceOrCodePrefix({ number: 1, codePrefix: '1,id.gt.0' }))
})

test('labels are grouped by product, the biggest group first, numbers in order', () => {
  const groups = groupLabels([
    { id: 9, etiquetado: 'FW2', ubicacion: 'A14' },
    { id: 3, etiquetado: 'FW10', ubicacion: null },
    { id: 7, etiquetado: 'FW2', ubicacion: 'B35' },
    { id: 4, etiquetado: 'FW9', ubicacion: null },
  ])
  assert.deepEqual(groups, [
    { etiquetado: 'FW2', pieces: [{ id: 7, ubicacion: 'B35' }, { id: 9, ubicacion: 'A14' }] },
    { etiquetado: 'FW9', pieces: [{ id: 4, ubicacion: null }] },
    { etiquetado: 'FW10', pieces: [{ id: 3, ubicacion: null }] },
  ])
  assert.deepEqual(groupLabels([]), [])
})

test('a label in a hand keeps whose hand it is in', () => {
  assert.deepEqual(groupLabels([{ id: 5, etiquetado: 'FW2', ubicacion: null, holder: 'editor@example.test' }]), [
    { etiquetado: 'FW2', pieces: [{ id: 5, ubicacion: null, holder: 'editor@example.test' }] },
  ])
})

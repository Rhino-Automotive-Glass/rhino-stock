import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupLabels, parseLabelSearch } from './label-lists.ts'

test('a search is a label number, with or without its zeros, or part of a product code', () => {
  assert.deepEqual(parseLabelSearch('123'), { number: 123 })
  assert.deepEqual(parseLabelSearch(' 000123 '), { number: 123 })
  assert.deepEqual(parseLabelSearch(' rq0000 '), { code: 'RQ0000' })
  assert.deepEqual(parseLabelSearch('No. 000123'), { code: 'NO. 000123' })
  assert.equal(parseLabelSearch('   '), null)
  assert.equal(parseLabelSearch(''), null)
  assert.equal(parseLabelSearch('0'), null, 'there is no label 0')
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

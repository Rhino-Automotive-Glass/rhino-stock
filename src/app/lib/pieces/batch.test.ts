import test from 'node:test'
import assert from 'node:assert/strict'
import { eligible, validBatch, validIds, type CheckedLabel } from './batch.ts'

const version = 'a'.repeat(32)
const destination = { id: 2, name: 'A14', areaId: 1, area: 'A' }
const request = { scan_id: crypto.randomUUID(), versions: { 12: version }, destination, action: 'in' }

test('each operation accepts only its own group, including mixed lists', () => {
  const results = ['stock', 'unknown', 'new', 'already_out', 'cancelled', 'stock', 'new'] as const
  const labels: CheckedLabel[] = results.map((result, i) => ({
    id: i + 1, result, version, etiquetado: null, holder: null, ubicacion: null,
  }))
  for (const op of ['in', 'move', 'out'] as const) {
    const ids = labels.filter((item) => eligible(item, op)).map(({ id }) => id)
    assert.deepEqual(ids, op === 'in' ? [3, 7] : [1, 6])
    assert.equal(eligible({ ...labels[0], version: null }, op), false)
  }
})

test('batch checks reject duplicate, oversized, empty and invalid lists', () => {
  const ids = Array.from({ length: 200 }, (_, i) => i + 1)
  assert.ok(validIds(ids))
  for (const invalid of [[], [1, 1], [0], ['1'], [-1], [0.1], [...ids, 201], null]) assert.ok(!validIds(invalid))
})

test('confirmation needs a version per label and exactly one valid destination or exit reason', () => {
  for (const action of ['sold', 'broken']) {
    assert.ok(validBatch({ ...request, action, destination: null }))
    assert.ok(!validBatch({ ...request, action }))
  }
  for (const action of ['in', 'move']) {
    assert.ok(validBatch({ ...request, action }))
    assert.ok(!validBatch({ ...request, action, destination: null }))
  }
  for (const invalid of [
    { action: 'out' }, { action: 'return' }, { versions: {} }, { versions: { '01': version } },
    { versions: { 1: null } }, { versions: { 12: 'not a version' } }, { scan_id: '' },
    { destination: { ...destination, areaId: 0 } }, { destination: { ...destination, name: '' } },
  ]) assert.ok(!validBatch({ ...request, ...invalid }))
})

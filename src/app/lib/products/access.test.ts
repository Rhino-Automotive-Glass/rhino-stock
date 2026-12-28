import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readProductAccess } from './access.ts'

const limits = {
  max_rows: 1000, max_bytes: 2000000, preview_minutes: 30, previews: 5, page_size: 100,
  query_length: 100, sku_length: 64, name_length: 300, barcode_length: 64,
}
const ready = { contract: 1, supported: true, can_manage: true, reason: null, limits }
const status = (data: unknown, error: { code?: string } | null = null) => readProductAccess({ data, error }).status

test('ready only when the database says supported and permitted, with the limits', () => {
  assert.deepEqual(readProductAccess({ data: ready, error: null }), { status: 'ready', limits })
})

test('each refusal keeps its reason', () => {
  assert.equal(status({ ...ready, can_manage: false, reason: 'permission' }), 'permission')
  assert.equal(status({ ...ready, supported: false, can_manage: false, reason: 'unsupported' }), 'unsupported')
  assert.equal(status({ ...ready, supported: false, can_manage: false, reason: 'inconsistent' }), 'inconsistent')
})

test('a database without the migration does not administer products', () => {
  assert.equal(status(null, { code: 'PGRST202' }), 'unsupported')
})

test('failures and answers that are not understood never open the section', () => {
  assert.equal(status(null, { code: '42501' }), 'permission')
  for (const [data, error] of [
    [null, { code: '57014' }],
    [null, { code: '' }],
    [ready, { code: 'PGRST301' }],
    [null, null],
    ['ready', null],
    [{ ...ready, contract: 2 }, null],
    [{ ...ready, contract: undefined }, null],
    [{ ...ready, can_manage: 'true' }, null],
    [{ ...ready, supported: 1 }, null],
    [{ ...ready, limits: undefined }, null],
    [{ ...ready, limits: { ...limits, sku_length: '64' } }, null],
    [{ ...ready, limits: { ...limits, name_length: 0 } }, null],
    [{ ...ready, supported: false, can_manage: false, reason: 'later' }, null],
  ] as [unknown, { code?: string } | null][]) {
    assert.equal(status(data, error), 'unavailable', JSON.stringify([data, error]))
  }
  assert.equal(status({ ...ready, supported: false }), 'unavailable', 'permitted but not supported makes no sense')
})

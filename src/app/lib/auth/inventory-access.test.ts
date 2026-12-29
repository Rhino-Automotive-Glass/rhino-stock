import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inventoryAccess, isSameAccess, readStockGrants } from './inventory-access.ts'

const ok = (data: unknown) => ({ data, error: null })
const failed = { data: null, error: { code: '57014' } }
const stock = (action: string, resource = 'inventory') => ({ app: 'stock', action, resource })

test('seeing the inventory needs the permission and a role', () => {
  assert.equal(readStockGrants(ok([stock('view')]), ok(10))?.canView, true)
  assert.equal(readStockGrants(ok([stock('view')]), ok(100))?.canView, true)
  assert.equal(readStockGrants(ok([stock('view')]), ok(0))?.canView, false)
  assert.equal(readStockGrants(ok([]), ok(100))?.canView, false)
})

test('no other permission gives it', () => {
  const others = [stock('create'), stock('adjust_inventory'), stock('approve'), stock('delete'), stock('print', 'labels'),
    stock('scan'), stock('manage', 'racks'), stock('manage', 'products'), { app: 'code', action: 'view', resource: 'inventory' }]
  const read = readStockGrants(ok(others), ok(100))
  assert.equal(read?.canView, false)
  assert.equal(read?.granted.has('scan.inventory'), true)
  assert.equal(read?.granted.size, 8)
})

test('a failed or strange answer is not "no permission": nobody knows', () => {
  assert.equal(readStockGrants(failed, ok(100)), null)
  assert.equal(readStockGrants(ok([stock('view')]), failed), null)
  assert.equal(readStockGrants(ok(null), ok(100)), null)
  assert.equal(readStockGrants(ok({ message: 'x' }), ok(100)), null)
  assert.equal(readStockGrants(ok([stock('view')]), ok(null)), null)
  assert.equal(readStockGrants(ok([stock('view')]), ok('100')), null)
})

test('a page belongs to one person with the same two permissions', () => {
  const page = inventoryAccess({ userId: 'a', permissions: { canView: true, canConfirm: false } })
  assert.deepEqual(page, { actor_id: 'a', can_view: true, can_confirm: false })
  assert.equal(isSameAccess(page, { ...page }), true)
  for (const change of [{ actor_id: 'b' }, { can_view: false }, { can_confirm: true }]) {
    assert.equal(isSameAccess(page, { ...page, ...change }), false)
  }
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeEvent, describeStatus, formatDate, formatDateTime } from './text.ts'

test('dates are those of Mexico, not of the server', () => {
  assert.equal(formatDate('2026-12-13T03:00:00Z'), '12 dic 2026')
  assert.match(formatDateTime('2026-12-13T03:05:00Z'), /^12 dic 2026, 9:05/)
})

test('statuses and history in plain Spanish', () => {
  assert.equal(describeStatus({ status: 'printed', ubicacion: null }), 'Impresa, sin escanear')
  assert.equal(describeStatus({ status: 'in_rack', ubicacion: 'A14' }), 'En rack A14')
  assert.equal(describeStatus({ status: 'sold', ubicacion: null }), 'Vendida')
  assert.equal(describeEvent({ action: 'scanned_in', ubicacion: 'A14' }), 'Entró al rack A14')
  assert.equal(describeEvent({ action: 'sold', ubicacion: 'A14' }), 'Vendida, estaba en A14')
  assert.equal(describeEvent({ action: 'sold', ubicacion: null }), 'Vendida')
  assert.equal(describeEvent({ action: 'returned', ubicacion: 'B35' }), 'Regresó al stock, rack B35')
})

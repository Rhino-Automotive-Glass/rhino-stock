import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ScanInResponse } from '@/types/pieces'
import { describeAlert, describeEvent, describeScan, describeStatus, formatDate, formatDateTime } from './text.ts'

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

const piece = {
  id: 123, product_code_id: 'p', etiquetado: 'RQ00003GT', status: 'in_rack', ubicacion: 'A14',
  batch_id: 'b', created_by: 'x', created_at: '', updated_at: '',
} as const
const last = { action: 'scanned_in', ubicacion: 'A14', actor: 'ana@example.test', created_at: '2026-12-12T22:18:00Z' }
const scan = { scanId: 's', pieceId: 123, rack: 'A14' }

test('a saved scan says what happened', () => {
  const done = (result: 'added' | 'moved' | 'returned') =>
    describeScan({ ...scan, state: 'done', response: { result, piece, last } })
  assert.deepEqual(done('added'), { tone: 'ok', text: '✓ RQ00003GT No. 000123 en A14' })
  assert.deepEqual(done('moved'), { tone: 'ok', text: '✓ RQ00003GT No. 000123 movida a A14' })
  assert.deepEqual(done('returned'), { tone: 'ok', text: '✓ RQ00003GT No. 000123 regresó al stock en A14' })
})

test('a scan that is not saved never looks saved', () => {
  assert.deepEqual(describeScan({ ...scan, state: 'saving' }), { tone: 'waiting', text: 'No. 000123 guardando…' })
  assert.deepEqual(describeScan({ ...scan, state: 'retrying', message: 'Sin conexión' }),
    { tone: 'error', text: 'No. 000123 No guardado. Sin conexión, se reintentará solo' })
  assert.deepEqual(describeScan({ ...scan, state: 'failed', message: 'No tienes permiso' }),
    { tone: 'error', text: 'No. 000123 No guardado. No tienes permiso' })
})

test('alerts say why the piece was not added', () => {
  const title = (result: ScanInResponse['result'], changes: object = {}) =>
    describeAlert(123, { result, piece: { ...piece, ...changes }, last })?.title
  assert.equal(title('duplicate_same_rack'), 'No. 000123 ya está en A14')
  assert.equal(title('duplicate_other_rack', { ubicacion: 'B35' }), 'No. 000123 ya está en B35')
  assert.equal(title('already_out', { status: 'sold', ubicacion: null }), 'No. 000123 ya salió del stock (vendida)')
  assert.equal(title('already_out', { status: 'broken', ubicacion: null }), 'No. 000123 ya salió del stock (rota)')
  assert.equal(title('cancelled'), 'La etiqueta No. 000123 está cancelada')
  assert.equal(title('added'), undefined)
  assert.deepEqual(describeAlert(9, { result: 'unknown', piece: null, last: null }),
    { title: 'La etiqueta No. 000009 no existe', detail: null })
  assert.equal(describeAlert(123, { result: 'duplicate_same_rack', piece, last })?.detail,
    `RQ00003GT. Entró al rack A14 · ${formatDateTime(last.created_at)} · ana@example.test`)
})

test('a rack that is not in the list any more is an alert, not a saved scan', () => {
  const response: ScanInResponse = { result: 'unknown_rack', piece: null, last: null }
  assert.deepEqual(describeAlert(123, response),
    { title: 'No. 000123 no se guardó: ese rack ya no está en la lista', detail: 'Elige otro rack y escanéala de nuevo.' })
  assert.equal(describeScan({ ...scan, state: 'done', response }).tone, 'alert')
})

test('a corrected product reads as before and after', () => {
  assert.equal(
    describeEvent({ action: 'corrected', ubicacion: 'A14', etiquetado_antes: 'RQ00003GT', etiquetado: 'RS00170GT' }),
    'Producto corregido: RQ00003GT → RS00170GT'
  )
})

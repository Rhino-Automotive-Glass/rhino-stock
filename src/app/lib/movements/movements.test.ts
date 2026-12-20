import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ACTION_GROUPS,
  actionLabel,
  dayLabel,
  filtersToSearch,
  fromTo,
  parseFilters,
  periodBounds,
  quoteFilter,
  searchQuery,
  sinceLabel,
  timeLabel,
  toCsv,
  type MovementRow,
} from './movements.ts'

// Thursday 17 December 2026, 14:11 in Mexico City (UTC-6).
const NOW = new Date('2026-12-17T20:11:00Z')

test('filters come from the URL, and anything odd falls back to the default', () => {
  assert.deepEqual(parseFilters({}), {
    periodo: '7', desde: null, hasta: null, accion: null, area: null, rack: null, persona: null, q: null, antes: null,
  })
  assert.deepEqual(
    parseFilters({
      periodo: 'fechas', desde: '2026-12-01', hasta: '2026-12-05', accion: 'salidas', area: 'BODEGA X',
      rack: ' A14 ', persona: 'ana@example.test', q: ' RQ0 ', antes: '120',
    }),
    {
      periodo: 'fechas', desde: '2026-12-01', hasta: '2026-12-05', accion: 'salidas', area: 'BODEGA X',
      rack: 'A14', persona: 'ana@example.test', q: 'RQ0', antes: 120,
    }
  )
  const odd = parseFilters({
    periodo: 'siempre', desde: '2026-13-40', accion: 'todo', rack: '', persona: ['a@x', 'b@x'], antes: '-3',
  })
  assert.deepEqual(odd, { ...parseFilters({}), persona: 'a@x' })
  // Dates the wrong way round are swapped; a missing end is today.
  assert.deepEqual(
    [parseFilters({ periodo: 'fechas', desde: '2026-12-09', hasta: '2026-12-02' })].map(({ desde, hasta }) => [desde, hasta]),
    [['2026-12-02', '2026-12-09']]
  )
  // "Fechas" without a valid start shows the last 7 days.
  assert.equal(parseFilters({ periodo: 'fechas' }).periodo, '7')
})

test('a period starts and ends at midnight in Mexico City', () => {
  const at = (query: Record<string, string>) => periodBounds(parseFilters(query), NOW)
  assert.deepEqual(at({ periodo: 'hoy' }), { from: '2026-12-17T06:00:00.000Z', to: null })
  assert.deepEqual(at({}), { from: '2026-12-11T06:00:00.000Z', to: null })
  assert.deepEqual(at({ periodo: '30' }), { from: '2026-11-18T06:00:00.000Z', to: null })
  assert.deepEqual(at({ periodo: 'fechas', desde: '2026-12-01', hasta: '2026-12-05' }), {
    from: '2026-12-01T06:00:00.000Z',
    to: '2026-12-06T06:00:00.000Z',
  })
  assert.deepEqual(at({ periodo: 'fechas', desde: '2026-12-15' }), { from: '2026-12-15T06:00:00.000Z', to: null })
  // 23:30 in Mexico City is already tomorrow in UTC, and still today here.
  assert.deepEqual(periodBounds(parseFilters({ periodo: 'hoy' }), new Date('2026-12-18T05:30:00Z')), {
    from: '2026-12-17T06:00:00.000Z',
    to: null,
  })
})

test('every action belongs to one group', () => {
  assert.deepEqual(ACTION_GROUPS, {
    entradas: { label: 'Entradas', actions: ['scanned_in', 'returned'] },
    movimientos: { label: 'Movimientos', actions: ['picked_up', 'taken', 'put_down', 'moved'] },
    salidas: { label: 'Salidas', actions: ['sold', 'broken'] },
    etiquetas: { label: 'Etiquetas', actions: ['printed', 'reprinted', 'cancelled', 'corrected'] },
  })
})

const event = (action: string, fields: Partial<MovementRow> = {}): MovementRow => ({
  id: 1, piece_id: 150, action, ubicacion: null, actor: 'pedro@x', created_at: NOW.toISOString(),
  etiquetado_antes: null, etiquetado: null, rack_antes: null, area: null, area_antes: null, mano_antes: null, sin_escaneo: false,
  product: 'RQ00003GT', ...fields,
})

test('where each action took a piece from, and to', () => {
  const rack = (name: string) => ({ kind: 'rack', name, area: null })
  const hand = (email: string) => ({ kind: 'hand', email })
  const cases: [MovementRow, unknown][] = [
    [event('printed'), { from: null, to: null }],
    [event('reprinted'), { from: null, to: null }],
    [event('scanned_in', { ubicacion: 'B03' }), { from: { kind: 'new' }, to: rack('B03') }],
    [event('returned', { ubicacion: 'A14' }), { from: { kind: 'out' }, to: rack('A14') }],
    [event('moved', { ubicacion: 'B35', rack_antes: 'A14' }), { from: rack('A14'), to: rack('B35') }],
    [event('moved', { ubicacion: 'B35' }), { from: null, to: rack('B35') }],
    [event('picked_up', { rack_antes: 'A14', actor: 'juan@x' }), { from: rack('A14'), to: hand('juan@x') }],
    [event('taken', { mano_antes: 'juan@x' }), { from: hand('juan@x'), to: hand('pedro@x') }],
    [event('put_down', { mano_antes: 'pedro@x', ubicacion: 'S03' }), { from: hand('pedro@x'), to: rack('S03') }],
    [event('sold', { ubicacion: 'A12' }), { from: rack('A12'), to: { kind: 'out' } }],
    [event('broken', { mano_antes: 'juan@x' }), { from: hand('juan@x'), to: { kind: 'out' } }],
    [event('cancelled'), { from: null, to: null }],
    [event('corrected', { ubicacion: 'A12' }), { from: null, to: null }],
  ]
  for (const [row, expected] of cases) assert.deepEqual(fromTo(row), expected, row.action)
})

test('actions have a short name and a colour group', () => {
  assert.deepEqual(actionLabel('put_down'), { text: 'Dejada', tone: 'down' })
  assert.deepEqual(actionLabel('picked_up'), { text: 'Levantada', tone: 'up' })
  assert.deepEqual(actionLabel('taken'), { text: 'Tomada', tone: 'up' })
  assert.deepEqual(actionLabel('moved'), { text: 'Movida', tone: 'down' })
  assert.deepEqual(actionLabel('scanned_in'), { text: 'Entrada', tone: 'in' })
  assert.deepEqual(actionLabel('returned'), { text: 'Regresada', tone: 'in' })
  assert.deepEqual(actionLabel('sold'), { text: 'Salida: vendida', tone: 'out' })
  assert.deepEqual(actionLabel('broken'), { text: 'Salida: rota', tone: 'out' })
  assert.deepEqual(actionLabel('printed'), { text: 'Impresa', tone: 'label' })
  assert.deepEqual(actionLabel('corrected'), { text: 'Corregida', tone: 'label' })
  assert.deepEqual(actionLabel('something_new'), { text: 'something_new', tone: 'label' })
})

test('values in a PostgREST filter are quoted, so they cannot add conditions', () => {
  assert.equal(quoteFilter('A14'), '"A14"')
  assert.equal(quoteFilter('a,b'), '"a,b"')
  assert.equal(quoteFilter('x),actor.neq.(y'), '"x),actor.neq.(y"')
  assert.equal(quoteFilter('say "hi"'), '"say \\"hi\\""')
  assert.equal(quoteFilter('back\\slash'), '"back\\\\slash"')
})

test('the search is a piece number or a product', () => {
  assert.deepEqual(searchQuery('123'), { number: 123, codePrefix: '123' })
  assert.deepEqual(searchQuery('000123'), { number: 123, codePrefix: '000123' })
  assert.deepEqual(searchQuery('No. 000123'), { number: 123 })
  assert.deepEqual(searchQuery('rq0003'), { code: 'RQ0003' })
  assert.deepEqual(searchQuery('50%_off'), { code: '50\\%\\_OFF' })
})

test('the CSV escapes what would break a column or run in a spreadsheet', () => {
  const csv = toCsv([
    event('put_down', { mano_antes: 'juan@x', ubicacion: 'S03', area: 'BODEGA SUR', product: 'RQ, "special"\nline' }),
    event('picked_up', { rack_antes: 'A14', sin_escaneo: true, product: '=HYPERLINK("x")' }),
  ])
  assert.equal(
    csv,
    '﻿Fecha,Hora,Acción,Pieza,Producto,De,A,Persona,Sin escanear\r\n' +
      '2026-12-17,14:11,Dejada,000150,"RQ, ""special""\nline",mano de juan@x,S03 (BODEGA SUR),pedro@x,\r\n' +
      '2026-12-17,14:11,Levantada,000150,"\'=HYPERLINK(""x"")",A14 (área desconocida),mano de pedro@x,pedro@x,sí\r\n'
  )
})

test('days and times read the way people say them, in Mexico City', () => {
  assert.equal(dayLabel('2026-12-17T20:11:00Z', NOW), 'Hoy, jueves 17 de diciembre')
  assert.equal(dayLabel('2026-12-17T05:59:00Z', NOW), 'Ayer, miércoles 16 de diciembre')
  assert.equal(dayLabel('2026-12-10T18:00:00Z', NOW), 'jueves 10 de diciembre')
  assert.equal(dayLabel('2025-12-10T18:00:00Z', NOW), 'miércoles 10 de diciembre de 2025')
  assert.equal(timeLabel('2026-12-17T20:11:00Z'), '14:11')
})

test('how long pieces have been in a hand, and when that is too long', () => {
  assert.deepEqual(sinceLabel('2026-12-17T16:42:00Z', NOW), { text: 'desde hoy 10:42', isLate: false })
  assert.deepEqual(sinceLabel('2026-12-16T23:40:00Z', NOW), { text: 'desde ayer 17:40', isLate: false })
  assert.deepEqual(sinceLabel('2026-12-16T20:10:00Z', NOW), { text: 'desde ayer 14:10', isLate: true })
  assert.deepEqual(sinceLabel('2026-12-14T15:00:00Z', NOW), { text: 'desde hace 3 días', isLate: true })
})

test('filters go back into a URL, without the defaults', () => {
  assert.equal(filtersToSearch(parseFilters({})), '')
  const filters = parseFilters({ periodo: 'fechas', desde: '2026-12-01', accion: 'salidas', persona: 'a@x', antes: '9' })
  assert.equal(filtersToSearch(filters), '?periodo=fechas&desde=2026-12-01&accion=salidas&persona=a%40x&antes=9')
  assert.equal(filtersToSearch(filters, { antes: null }), '?periodo=fechas&desde=2026-12-01&accion=salidas&persona=a%40x')
  assert.equal(filtersToSearch(parseFilters({ periodo: 'hoy', rack: 'A 14' }), { antes: 42 }), '?periodo=hoy&rack=A+14&antes=42')
})

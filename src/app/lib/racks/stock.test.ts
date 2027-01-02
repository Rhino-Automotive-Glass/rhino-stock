import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countPieces, describeRack, describeSearch, listRackContent, searchRackMap, searchStock, summarizeStock } from './stock.ts'

const row = (etiquetado: string, ubicacion: string, unidades: number | null, unidades_2: number | null = null) =>
  ({ etiquetado, ubicacion, unidades, unidades_2 })

test('each rack adds up its scanned pieces and its counted units, per product', () => {
  const { byRack } = summarizeStock(
    [
      { etiquetado: 'FW1', ubicacion: 'A14', piezas: 2 },
      { etiquetado: 'FW2', ubicacion: 'A14', piezas: 1 },
    ],
    [row('FW1', 'a 14', 3), row('FW3', 'A14', null, 4), row('FW4', 'A14', 0)],
    ['A14', 'A 14', 'B35']
  )

  // "a 14" is written like the rack "A 14", not like "A14".
  assert.deepEqual(byRack['A 14'], {
    withQr: 0, counted: 3, rows: 1,
    products: [{ etiquetado: 'FW1', withQr: 0, counted: 3, disagree: false }],
  })
  assert.deepEqual(byRack['A14'], {
    withQr: 3, counted: 4, rows: 2,
    products: [
      { etiquetado: 'FW3', withQr: 0, counted: 4, disagree: false },
      { etiquetado: 'FW1', withQr: 2, counted: 0, disagree: false },
      { etiquetado: 'FW2', withQr: 1, counted: 0, disagree: false },
      { etiquetado: 'FW4', withQr: 0, counted: 0, disagree: false },
    ],
  })
  assert.deepEqual(byRack['B35'], { withQr: 0, counted: 0, rows: 0, products: [] })
})

test('when the two counts differ, the first one is shown and the product is marked', () => {
  const { byRack } = summarizeStock([], [row('FW1', 'B35', 5, 6)], ['B35'])
  assert.deepEqual(byRack['B35'].products, [{ etiquetado: 'FW1', withQr: 0, counted: 5, disagree: true }])
})

test('counted units in places that are not racks of the list are kept apart', () => {
  const { elsewhere } = summarizeStock(
    [],
    [row('FW1', 'piso', 2), row('FW2', 'Piso ', 5), row('FW3', '', 1), row('FW4', 'A14', 9), row('FW5', 'bodega', 0)],
    ['A14']
  )
  assert.deepEqual(elsewhere, [
    { place: 'PISO', units: 7 },
    { place: 'Sin ubicación', units: 1 },
    { place: 'BODEGA', units: 0 },
  ])
})

test('searching a product finds it in every rack, ignoring spaces and case', () => {
  const { byRack } = summarizeStock(
    [
      { etiquetado: 'FW 04491', ubicacion: 'A14', piezas: 2 },
      { etiquetado: 'FW04491', ubicacion: 'B35', piezas: 1 },
      { etiquetado: 'DW1', ubicacion: 'B35', piezas: 7 },
    ],
    [row('FW04491', 'B35', 4)],
    ['A14', 'B35']
  )

  const found = searchStock(byRack, ' fw0449 ')
  assert.deepEqual(found, { units: 7, racks: [{ name: 'B35', units: 5 }, { name: 'A14', units: 2 }] })
  assert.equal(describeSearch(found!), '7 piezas en 2 racks: B35 (5), A14 (2)')
  assert.equal(describeSearch(searchStock(byRack, 'dw1')!), '7 piezas en 1 rack: B35 (7)')
  assert.equal(describeSearch(searchStock(byRack, 'XX')!), 'Ningún rack tiene ese producto')
  assert.equal(searchStock(byRack, '  '), null)
})

test('what a rack holds, in words', () => {
  const rack = (withQr: number, counted: number, rows = counted ? 1 : 0) => describeRack({ withQr, counted, rows, products: [] })
  assert.equal(rack(0, 0), 'Vacío')
  assert.equal(rack(0, 0, 1), 'Sin piezas en el conteo manual')
  assert.equal(rack(1, 0), '1 pieza con QR')
  assert.equal(rack(0, 5), '5 piezas del conteo manual')
  assert.equal(rack(1, 5), '6 piezas: 1 con QR y 5 del conteo manual')
  assert.equal(countPieces(1), '1 pieza')
  assert.equal(countPieces(0), '0 piezas')
})

test('a rack lists each product with its label numbers, and the manual count in any letter case', () => {
  const content = listRackContent(
    'B35',
    [
      { id: 12, etiquetado: 'FW1' },
      { id: 3, etiquetado: 'FW1' },
      { id: 7, etiquetado: 'FW2' },
    ],
    [row('FW2', ' b35 ', 4), row('FW2', 'B35', null, 2), row('FW2', 'B 35', 50), row('FW3', 'b35', null), row('FW1', 'A14', 9)]
  )
  assert.deepEqual(content, [
    { etiquetado: 'FW2', pieces: [7], rows: 2, counted: 6 },
    { etiquetado: 'FW1', pieces: [3, 12], rows: 0, counted: null },
    // Counted by somebody else, so the number is hidden: the row is still there.
    { etiquetado: 'FW3', pieces: [], rows: 1, counted: null },
  ])
  assert.deepEqual(listRackContent('A 14', [], [row('FW1', 'A14', 9)]), [], '"A 14" and "A14" are two racks')
})


test('pieces in a hand are in no rack', () => {
  const { byRack, elsewhere } = summarizeStock(
    [
      { etiquetado: 'FW1', ubicacion: 'A14', piezas: 1 },
      { etiquetado: 'FW1', ubicacion: null, piezas: 2 },
    ],
    [],
    ['A14']
  )
  assert.equal(byRack.A14.withQr, 1)
  assert.deepEqual(elsewhere, [])
})


test('one rack map query finds locations or authorized product codes without duplicates', () => {
  const areas = [
    { id: 1, name: 'NORTE', racks: [{ id: 1, name: 'A14' }, { id: 2, name: 'A 14' }] },
    { id: 2, name: 'SUR', racks: [{ id: 3, name: 'B35' }, { id: 4, name: 'B36' }] },
    { id: 3, name: 'PATIO', racks: [] },
  ]
  const { byRack } = summarizeStock([
    { etiquetado: 'FW 04491', ubicacion: 'A14', piezas: 2 },
    { etiquetado: 'FW04491', ubicacion: 'B35', piezas: 1 },
    { etiquetado: 'A14-GLASS', ubicacion: 'B36', piezas: 1 },
    { etiquetado: 'A14-GLASS', ubicacion: 'A14', piezas: 1 },
  ], [], areas.flatMap(({ racks }) => racks.map(({ name }) => name)))
  const search = (query: string, stock = byRack as typeof byRack | null) => searchRackMap(areas, stock, query)
  const names = (result: ReturnType<typeof search>) => result.visibleAreas.flatMap(({ racks }) => racks.map(({ name }) => name))

  assert.deepEqual(names(search(' fw 04491 ')), ['A14', 'B35'])
  assert.equal(search('fw04491').found?.units, 3)
  assert.deepEqual(names(search('A14')), ['A14', 'B36'])
  assert.deepEqual([...search('A14').productRacks].sort(), ['A14', 'B36'])
  assert.deepEqual(names(search('NORTE')), ['A14', 'A 14'])
  assert.deepEqual(search('patio').visibleAreas, [areas[2]])
  assert.deepEqual(search('nothing').visibleAreas, [])
  assert.equal(search('  ').visibleAreas, areas)
  assert.equal(search('  ').found, null)
  assert.deepEqual(names(search('A14', null)), ['A14'])
  assert.deepEqual(search('fw04491', null).visibleAreas, [])
  assert.equal(search('fw04491', null).found, null)
})

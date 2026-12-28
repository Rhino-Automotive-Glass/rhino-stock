import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { workbook } from '../../../../../scripts/xlsx-writer.ts'
import { BAD_CELLS, BAD_FILES, book, csv, HEADERS } from '../../../../../tests/import/cases.ts'
import { READ_LIMITS, startWatch } from './limits.ts'
import { describeFileProblem, FileProblem } from './problems.ts'
import { readProductFile, type FileFormat } from './read.ts'

const MAX = 1000
const read = (format: FileFormat, bytes: Uint8Array, max = MAX) => readProductFile(format, bytes, max)
const values = async (format: FileFormat, bytes: Uint8Array) => (await read(format, bytes)).map((row) => row.values)

describe('files that are refused whole', () => {
  for (const { name, format, bytes, problem, says } of BAD_FILES) {
    it(`${format}: ${name}`, async () => {
      await assert.rejects(read(format, bytes()), (error) => {
        assert.ok(error instanceof FileProblem, String(error))
        assert.equal(error.code, problem)
        const message = describeFileProblem(error)
        assert.doesNotMatch(message, /undefined|NaN|\[object/)
        if (says) assert.match(message, says)
        return true
      })
    })
  }
})

describe('CSV', () => {
  it('keeps text exactly: accents, commas, quotes, line breaks, zeros, long codes', async () => {
    const bytes = csv(
      '\uFEFFsku,name,barcode,active',
      '000123,"Parabrisas “Ñandú”, año 2020",0750000000017,sí',
      '123,"Medida de 3"" y ""claro""",,no',
      '"A\nB","línea 1\r\nlínea 2",  ,SI',
      `${'9'.repeat(64)},  dos  espacios ,${'0'.repeat(64)},No`
    )
    assert.deepEqual(await read('csv', bytes), [
      { row: 2, values: { sku: '000123', name: 'Parabrisas “Ñandú”, año 2020', barcode: '0750000000017', active: true }, problems: [] },
      { row: 3, values: { sku: '123', name: 'Medida de 3" y "claro"', barcode: null, active: false }, problems: [] },
      { row: 4, values: { sku: 'A\nB', name: 'línea 1\r\nlínea 2', barcode: null, active: true }, problems: [] },
      { row: 5, line: 7, values: { sku: '9'.repeat(64), name: '  dos  espacios ', barcode: '0'.repeat(64), active: false }, problems: [] },
    ])
  })

  it('reads the three line endings, with or without one at the end', async () => {
    for (const end of ['\r\n', '\n', '\r']) {
      const text = [HEADERS.join(), 'A,,,no', 'B,,,sí'].join(end)
      for (const bytes of [Buffer.from(text), Buffer.from(text + end)]) {
        assert.deepEqual((await read('csv', bytes)).map(({ row, values }) => [row, values.sku]), [[2, 'A'], [3, 'B']])
      }
    }
  })

  it('counts blank lines, and skips them', async () => {
    const rows = await read('csv', csv('', HEADERS.join(), '', 'A,,,no', ',,,', '   ', 'B,,,no', ''))
    assert.deepEqual(rows.map(({ row, values }) => [row, values.sku]), [[4, 'A'], [7, 'B']])
  })

  it('finds the columns by their header, in any order', async () => {
    assert.deepEqual(await values('csv', csv(' Active ,BARCODE,Sku,name', 'sí,1,A,Uno')), [
      { sku: 'A', name: 'Uno', barcode: '1', active: true },
    ])
  })

  it('points to rows with too many or too few cells', async () => {
    const rows = await read('csv', csv(HEADERS.join(), 'A,Uno, dos,,no', 'B,,no', 'C,,,no'))
    assert.deepEqual(rows.map(({ row, problems }) => [row, problems]), [
      [2, [{ field: 'row', code: 'columns' }]],
      [3, [{ field: 'row', code: 'columns' }]],
      [4, []],
    ])
    assert.equal(rows[0].values.sku, 0)
  })

  it('reads sí and no only', async () => {
    const words = ['sí', 'Sí', 'SÍ', 'si', ' SI ', 'si\u0301', 'no', 'NO', '', ' ', 'x', '1', '0', 'true', 'activo', 'yes', 'sí.', 'x'.repeat(2000)]
    const rows = await read('csv', csv(HEADERS.join(), ...words.map((word, n) => `A${n},,,${word}`)))
    assert.deepEqual(rows.map(({ values }) => values.active),
      [true, true, true, true, true, true, false, false, null, null, 0, 0, 0, 0, 0, 0, 0, 0])
    assert.ok(rows.slice(10).every(({ problems }) => problems.length === 1 && problems[0].code === 'not_yes_no'))
  })

  it('points to every cell that cannot be what the person meant', async () => {
    const rows = await read('csv', csv(
      HEADERS.join(), '1.23E+05,=1+1,"7,5E+12",x', 'A\u0000B,\uFFFD,,no'.replace('\u0000', ''), `B,${'x'.repeat(READ_LIMITS.cell + 1)},,no`,
      'C,1E+05 es un nombre,,no', 'D,Â¿QuÃ©?,,no', 'E,¿Qué? Ã Â ©,,no'))
    assert.deepEqual(rows.map(({ problems }) => problems.map(({ field, code }) => `${field} ${code}`)), [
      ['sku number_cell', 'name formula', 'barcode number_cell', 'active not_yes_no'],
      ['name damaged_text'], ['name too_long'], [], ['name damaged_text'], [],
    ])
    assert.deepEqual(rows[0].values, { sku: 0, name: 0, barcode: 0, active: 0 })
  })
})

describe('workbooks', () => {
  it('keeps text exactly and skips blank rows', async () => {
    const long = '0'.repeat(64)
    assert.deepEqual(await read('xlsx', book([['000123', 'Ñandú, "x"\n<b>&amp;', long, 'sí'], [], [null, ' '], ['A', null, null, 'no']])), [
      { row: 2, values: { sku: '000123', name: 'Ñandú, "x"\n<b>&amp;', barcode: long, active: true }, problems: [] },
      { row: 5, values: { sku: 'A', name: '', barcode: null, active: false }, problems: [] },
    ])
  })

  for (const { name, cells, field, code, cell } of BAD_CELLS) {
    it(`points to ${name}`, async () => {
      const rows = await read('xlsx', book([['IMP-1', '', '', 'no'], cells]))
      assert.deepEqual(rows[0].problems, [])
      assert.deepEqual(rows[1].problems, [{ field, code, cell }])
    })
  }

  it('ignores hidden rows and columns with nothing in them, and the instructions sheet', async () => {
    const bytes = workbook([
      { name: 'Hoja1', rows: [HEADERS, ['A', '', '', 'no'], []], rowAttributes: { 3: 'hidden="1"' }, before: '<cols><col min="6" max="16384" hidden="1"/></cols>' },
      { name: ' INSTRUCCIONES ', rows: [['texto']], after: '<mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>' },
    ])
    assert.equal((await read('xlsx', bytes)).length, 1)
  })

  it('reads the files that other programs write', async () => {
    const folder = join(import.meta.dirname, '../../../../../tests/import/files')
    const files = readdirSync(folder).filter((file) => file.endsWith('.xlsx'))
    assert.deepEqual(files.sort(), ['exceljs.xlsx', 'openpyxl.xlsx', 'sheetjs.xlsx', 'xlsxwriter.xlsx'])
    for (const file of files) {
      const rows = await read('xlsx', readFileSync(join(folder, file)))
      assert.ok(rows.every(({ problems }) => problems.length === 0), file)
      assert.deepEqual(rows.map(({ row, values }) => [row, values.sku, values.barcode, values.active]), [
        [2, '000777', '0750000000777', true],
        [3, '777', null, false],
        [4, 'L'.repeat(64), '0'.repeat(64), true],
        [5, '  con espacios  ', null, false],
      ], file)
      assert.equal(rows[0].values.name, 'Parabrisas “Ñandú”, año 2020', file)
      assert.equal(rows[1].values.name, 'Dos\nrenglones y "comillas"', file)
    }
  })
})

describe('limits', () => {
  const products = (count: number) => Array.from({ length: count }, (_, n) => [`IMP-${n}`, null, null, 'no'])

  it('takes as many products as the database says, and not one more', async () => {
    assert.equal((await read('xlsx', book(products(5)), 5)).length, 5)
    await assert.rejects(read('xlsx', book(products(6)), 5), { code: 'too_many_rows' })
    assert.equal((await read('csv', csv(HEADERS.join(), ...products(1000).map((row) => row.join())))).length, 1000)
  })

  it('gives up when it takes too long', async () => {
    let time = 0
    const watch = startWatch(5, () => ++time)
    await assert.rejects(readProductFile('csv', csv(HEADERS.join(), ...products(20).map((row) => row.join())), MAX, watch), { code: 'too_slow' })
    time = 0
    await assert.rejects(readProductFile('xlsx', book(products(20)), MAX, startWatch(5, () => ++time)), { code: 'too_slow' })
  })

  it('reads the largest acceptable files well inside the time limit', async () => {
    const wide = Array.from({ length: 1000 }, (_, n) => [`IMP-${n}-${'x'.repeat(50)}`, 'ñ'.repeat(300), `${n}`.padStart(64, '0'), 'no'])
    for (const [format, bytes] of [['xlsx', book(wide)], ['csv', csv(HEADERS.join(), ...wide.map((row) => row.join()))]] as const) {
      const start = performance.now()
      assert.equal((await read(format, bytes)).length, 1000)
      assert.ok(performance.now() - start < READ_LIMITS.parseMs / 2, `${format} took ${performance.now() - start} ms`)
    }
  })
})

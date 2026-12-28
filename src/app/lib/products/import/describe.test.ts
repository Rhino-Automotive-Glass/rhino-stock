import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { csvCell, describeImportError, describeLosses, describeResult, errorsCsv, placeOf } from './describe.ts'
import { readProductFile } from './read.ts'
import type { ImportError, ImportRow, ProductLimits } from '../../../../types/products.ts'

const limits = { sku_length: 64, name_length: 300, barcode_length: 64 } as ProductLimits
const totals = { rows: 0, create: 0, update: 0, unchanged: 0, invalid: 0, activate: 0, deactivate: 0, clear_name: 0, clear_barcode: 0 }
const row = (more: Partial<ImportRow>): ImportRow => ({
  row: 2, action: 'invalid', sku: 'A', before: null, after: null, changes: [], errors: [], ...more,
})

describe('texts of an import', () => {
  it('has words for every error, with the numbers it needs', () => {
    const fields = ['sku', 'name', 'barcode', 'active', 'row']
    const codes = [
      'number_cell', 'boolean_cell', 'error_cell', 'formula', 'damaged_text', 'not_yes_no', 'columns', 'too_long',
      'invalid_characters', 'required', 'duplicate_in_batch', 'taken',
    ]
    for (const code of codes) {
      for (const field of fields) {
        for (const cell of [undefined, 'A7']) {
          const text = describeImportError({ field, code, cell, first_row: 3, sku: 'B' }, limits)
          assert.doesNotMatch(text, /undefined|NaN/)
          assert.match(text, /[.]$/)
        }
      }
    }
    assert.match(describeImportError({ field: 'sku', code: 'number_cell', cell: 'A7' }, limits), /vuelve a escribir/)
    assert.match(describeImportError({ field: 'sku', code: 'duplicate_in_batch', first_row: 3 }, limits), /la primera es la 3/)
    assert.match(describeImportError({ field: 'barcode', code: 'taken', sku: 'B' }, limits), /ya es del producto B/)
  })

  it('counts a product once', () => {
    assert.equal(describeResult({ ...totals, create: 1, update: 2 }), '1 producto nuevo y 2 que cambian')
    assert.equal(describeResult({ ...totals, create: 1200 }), '1,200 productos nuevos')
    assert.equal(describeResult(totals), '')
    assert.deepEqual(describeLosses({ ...totals, deactivate: 1, clear_name: 2 }), [
      '1 se desactiva: ya no se podrá elegir al imprimir', '2 pierden su nombre',
    ])
    assert.equal(placeOf({ row: 5, line: 9 }), 'Fila 5 (línea 9 del texto)')
  })
})

describe('the file with the errors', () => {
  it('has nothing that a spreadsheet would run', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r', '＝', '＋', '－', '＠']) {
      const cell = csvCell(`${start}cmd|' /C calc'!A0`)
      assert.match(cell, /^"?'/, JSON.stringify(cell))
    }
    assert.equal(csvCell('=1,"2"'), `"'=1,""2"""`)
    assert.equal(csvCell('a\nb'), '"a\nb"')
    assert.equal(csvCell('000123'), '000123')
  })

  it('has a line for every error, and reads back as CSV', async () => {
    const errors: ImportError[] = [{ field: 'sku', code: 'number_cell', cell: 'A7' }, { field: 'active', code: 'required' }]
    const text = errorsCsv([row({ action: 'create' }), row({ row: 7, sku: '=1+1', errors }), row({ row: 8, sku: null, errors: errors.slice(1) })], limits)
    assert.ok(text.startsWith('\uFEFFFila,Celda,Código,Dato,Qué corregir\r\n7,A7,\'=1+1,Código,"Es un número'))
    assert.equal(text.trimEnd().split('\r\n').length, 4)
    // It is not a file of products: choosing it by mistake says so.
    await assert.rejects(readProductFile('csv', Buffer.from(text), 1000), { code: 'headers' })
  })
})

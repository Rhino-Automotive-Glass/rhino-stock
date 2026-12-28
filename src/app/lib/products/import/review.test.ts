import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { batchProblem, reviewOf } from './review.ts'
import type { ReadRow } from './table.ts'
import type { FieldError } from '../../../../types/products.ts'

const totals = { rows: 2, create: 1, update: 0, unchanged: 0, invalid: 1, activate: 0, deactivate: 0, clear_name: 0, clear_barcode: 0 }
const database = (errors: FieldError[][], valid = false) => ({
  valid, totals, preview_id: null, digest: null, expires_at: null,
  // As it comes, with fields that the screen does not need.
  rows: errors.map((some, index) => ({
    row: index + 1, product_id: 'x', version: 'y', action: some.length ? 'invalid' as const : 'create' as const,
    sku: 'A', before: null, after: null, changes: [], errors: some,
  })),
})
const read = (row: number, problems: ReadRow['problems'] = [], line?: number): ReadRow => ({
  row, ...(line === undefined ? {} : { line }), values: { sku: 'A', name: '', barcode: null, active: true }, problems,
})

describe('reviewOf', () => {
  it('speaks of rows of the file, also for the first of a duplicate', () => {
    const review = reviewOf(database([[], [{ field: 'sku', code: 'duplicate_in_batch', first_row: 1 }]]), [read(4), read(9, [], 12)])!
    assert.deepEqual(review.rows.map(({ row, line, errors }) => ({ row, line, errors })), [
      { row: 4, line: undefined, errors: [] },
      { row: 9, line: 12, errors: [{ field: 'sku', code: 'duplicate_in_batch', first_row: 4 }] },
    ])
    assert.ok(!('product_id' in review.rows[0]) && !('version' in review.rows[0]))
  })

  it('says why a cell could not be read, instead of what the database saw in its place', () => {
    const review = reviewOf(
      database([
        [{ field: 'sku', code: 'not_text' }, { field: 'barcode', code: 'taken', sku: 'B' }],
        [{ field: 'sku', code: 'not_text' }, { field: 'name', code: 'not_text' }],
      ]),
      [read(2, [{ field: 'sku', code: 'number_cell', cell: 'A2' }]), read(3, [{ field: 'row', code: 'columns' }])]
    )!
    assert.deepEqual(review.rows.map(({ errors }) => errors), [
      [{ field: 'sku', code: 'number_cell', cell: 'A2' }, { field: 'barcode', code: 'taken', sku: 'B' }],
      [{ field: 'row', code: 'columns' }],
    ])
  })

  it('is nothing when the two do not agree', () => {
    assert.equal(reviewOf(database([[]]), [read(2), read(3)]), null)
    assert.equal(reviewOf(database([[]], true), [read(2, [{ field: 'sku', code: 'formula' }])]), null)
  })
})

describe('batchProblem', () => {
  it('knows a batch refused whole', () => {
    assert.equal(batchProblem([{ field: 'rows', code: 'too_large' }]), 'too_much_text')
    assert.equal(batchProblem([{ field: 'rows', code: 'too_many_rows' }]), 'too_many_rows')
    assert.equal(batchProblem([{ field: 'sku', code: 'too_large' }]), undefined)
    assert.equal(batchProblem(undefined), undefined)
  })
})

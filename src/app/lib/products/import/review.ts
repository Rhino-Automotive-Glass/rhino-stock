import type { FieldError, FileProblemCode, ImportError, ImportPreview, ImportRow } from '@/types/products'
import type { ReadRow } from './table.ts'

/** What `preview_stock_product_batch` answers; its rows are in the order they were sent. */
type DatabasePreview = Omit<ImportPreview, 'rows'> & {
  rows: (Omit<ImportRow, 'line' | 'errors'> & { errors: FieldError[] })[]
}

/**
 * The database's preview in terms of the file: its rows instead of places in
 * a list, and why a cell could not be read instead of the "not text" that the
 * database saw. Null when the two disagree about whether it can be confirmed.
 */
export function reviewOf(preview: DatabasePreview, read: ReadRow[]): ImportPreview | null {
  if (preview.rows.length !== read.length) return null
  if (preview.valid && read.some(({ problems }) => problems.length > 0)) return null

  const rows = preview.rows.map(({ action, sku, before, after, changes, errors }, index): ImportRow => {
    const { row, line, problems } = read[index]
    const isExplained = ({ field }: FieldError) =>
      problems.some((problem) => problem.field === field || problem.field === 'row')
    const others = errors.filter((error) => !isExplained(error)).map((error): ImportError =>
      error.first_row === undefined ? error : { ...error, first_row: read[error.first_row - 1].row })
    return { row, ...(line === undefined ? {} : { line }), action, sku, before, after, changes, errors: [...problems, ...others] }
  })
  const { valid, totals, preview_id, digest, expires_at } = preview
  return { valid, totals, rows, preview_id, digest, expires_at }
}

const BATCH_PROBLEMS: Record<string, FileProblemCode> = {
  empty: 'no_rows',
  too_many_rows: 'too_many_rows',
  too_large: 'too_much_text',
}

/** A batch refused whole (`field: 'rows'`) is a problem of the file. */
export const batchProblem = (errors: FieldError[] | undefined): FileProblemCode | undefined =>
  BATCH_PROBLEMS[errors?.find(({ field }) => field === 'rows')?.code ?? '']

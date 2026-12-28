// Product administration, as the database functions of migrations
// 20261227000001 and 20261228000001 answer it (docs/platform/phase-3a-handoff.md
// and phase-3-fixes-handoff.md).

export interface Product {
  id: string
  /** Text, exactly as stored: "000123" is not "123". Never changes. */
  sku: string
  /** May be empty. */
  name: string
  barcode: string | null
  active: boolean
  created_at: string
  updated_at: string
  /** Opaque: sent back with an edit, never built or read. */
  version: string
}

export interface FieldError {
  /** 'sku', 'name', 'barcode', 'active'; for a batch also 'row', 'rows' or the unexpected key. */
  field: string
  code: string
  /** Only 'taken': the product that has the code or barcode. */
  product_id?: string
  sku?: string
  /** Only 'duplicate_in_batch'. */
  first_row?: number
}

export interface ProductLimits {
  max_rows: number
  max_bytes: number
  preview_minutes: number
  previews: number
  page_size: number
  query_length: number
  sku_length: number
  name_length: number
  barcode_length: number
}

/** What /api/products answers to a change. 'unchanged': the values were already those. */
export interface ProductSaved {
  result: 'created' | 'updated' | 'unchanged'
  product: Product
}

export type ProductErrorCode =
  | 'signed_out'
  | 'session_changed'
  | 'forbidden'
  | 'unsupported'
  | 'inconsistent'
  | 'unavailable'
  | 'cross_origin'
  | 'invalid_request'
  | 'invalid'
  | 'taken'
  | 'stale_version'
  | 'request_reused'
  | 'not_found'
  | 'failed'
  // Only when importing a file:
  | 'invalid_file'
  | 'preview_unavailable'
  | 'preview_mismatch'
  | 'preview_stale'

/** Every refusal of /api/products. `error` is shown as it is. */
export interface ProductErrorBody {
  error: string
  code: ProductErrorCode
  /** With 'invalid' and 'taken'. */
  errors?: FieldError[]
  /** With 'stale_version': the product as it is now. */
  current?: Product
  /** With 'invalid_file': which problem `error` explains. */
  problem?: FileProblemCode
}

// Importing a file (docs/platform/phase-3c-handoff.md) ---------------------------

export type ProductColumn = 'sku' | 'name' | 'barcode' | 'active'

/** Why a whole file is refused before any product is looked at. */
export type FileProblemCode =
  | 'wrong_type' | 'empty_file' | 'too_large' | 'renamed' | 'old_or_locked'
  | 'not_utf8' | 'bad_quotes' | 'wrong_separator'
  | 'corrupt_workbook' | 'unsupported_workbook' | 'macros' | 'external' | 'hidden' | 'sheets' | 'merged' | 'formula'
  | 'too_expanded' | 'too_many_lines' | 'too_many_rows' | 'too_much_text' | 'too_slow'
  | 'headers' | 'no_rows'

/** Why one cell, or one row, cannot be read as it is. */
export type CellProblemCode =
  | 'number_cell' | 'boolean_cell' | 'error_cell' | 'formula' | 'damaged_text' | 'not_yes_no'
  | 'columns' | 'too_long' | 'invalid_characters'

export interface ImportError extends FieldError {
  /** Only in an .xlsx: "A7". */
  cell?: string
}

interface ImportValues {
  name: string
  barcode: string | null
  active: boolean
}

export interface ImportRow {
  /** The row as a spreadsheet numbers it. */
  row: number
  /** Only in a CSV, when it is another number: the line of the text. */
  line?: number
  action: 'create' | 'update' | 'unchanged' | 'invalid'
  sku: string | null
  before: ImportValues | null
  after: ImportValues | null
  changes: ('name' | 'barcode' | 'active')[]
  /** `first_row` is a row of the file too. */
  errors: ImportError[]
}

export interface ImportTotals {
  /** create + update + unchanged + invalid. */
  rows: number
  create: number
  update: number
  unchanged: number
  invalid: number
  // Among those of `update`:
  activate: number
  deactivate: number
  clear_name: number
  clear_barcode: number
}

/** What /api/products/import/preview answers. The last three: only when valid. */
export interface ImportPreview {
  valid: boolean
  totals: ImportTotals
  rows: ImportRow[]
  preview_id: string | null
  digest: string | null
  expires_at: string | null
}

/** What /api/products/import/confirm answers. */
export interface ImportReceipt {
  result: 'applied' | 'unchanged'
  /** The request id: the record of changes in the database has it too. */
  reference: string
  totals: ImportTotals
  confirmed_at: string
}

/**
 * What /api/products/import/discard answers. 'discarded': nobody can confirm
 * that preview any more. 'confirmed': it was already imported, and how.
 */
export type ImportDiscarded = { result: 'discarded' } | { result: 'confirmed'; receipt: ImportReceipt }

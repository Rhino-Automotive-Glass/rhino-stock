import { isStorable, trimSpaces } from '../values.ts'
import { READ_LIMITS } from './limits.ts'
import { FileProblem } from './problems.ts'
import type { CellProblemCode, ProductColumn } from '@/types/products'

/** A cell as the file has it: its exact text, or why there is none to trust. */
export type SourceCell = { text: string } | { problem: CellProblemCode }

export interface SourceRow {
  /** The number a spreadsheet shows, from 1. */
  row: number
  /** Only in a CSV: the line of the text file. */
  line?: number
  /** Only in a CSV: how many cells the record has. */
  width?: number
  /** By column, from 0. */
  cells: Map<number, SourceCell>
}

export interface CellProblem {
  /** 'row': the row as a whole. */
  field: ProductColumn | 'row'
  code: CellProblemCode
  /** Only in an .xlsx: "A7". */
  cell?: string
}

/** One product as it goes to the database. 0 stands for what could not be read: never valid there. */
export interface ProductRow {
  sku: string | 0
  name: string | 0
  barcode: string | null | 0
  active: boolean | null | 0
}

export interface ReadRow {
  row: number
  line?: number
  values: ProductRow
  problems: CellProblem[]
}

export const COLUMNS: readonly ProductColumn[] = ['sku', 'name', 'barcode', 'active']

const isBlank = (cell: SourceCell | undefined) => !cell || ('text' in cell && cell.text.trim() === '')
const isBlankRow = ({ cells }: SourceRow) => [...cells.values()].every(isBlank)

/** 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
  let name = ''
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name
  }
  return name
}

/** Where each column is. Exactly the four, in any order, each once. */
function readHeaders({ cells }: SourceRow): Map<ProductColumn, number> {
  const names = [...cells].filter(([, cell]) => !isBlank(cell))
    .map(([column, cell]) => ({ column, name: 'text' in cell ? cell.text.trim() : '?' }))
  if (names.length === 1 && /[;\t|]/.test(names[0].name)) throw new FileProblem('wrong_separator')

  const found = new Map<ProductColumn, number>()
  const unknown: string[] = []
  const repeated: string[] = []
  for (const { column, name } of names) {
    const known = COLUMNS.find((one) => one === name.toLowerCase())
    if (!known) unknown.push(name.slice(0, 40))
    else if (found.has(known)) repeated.push(known)
    else found.set(known, column)
  }
  const missing = COLUMNS.filter((name) => !found.has(name))
  if (missing.length + unknown.length + repeated.length > 0) {
    throw new FileProblem('headers', { missing, unknown: unknown.slice(0, 5), repeated })
  }
  return found
}

/** "Ã©" for "é", or a replacement character: saved with the wrong encoding before it got here. */
const DAMAGED = /\uFFFD|[ÃÂ][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013-\u203A\u20AC\u2122]/

/** What a spreadsheet leaves of a long code that it took for a number. */
const SCIENTIFIC = /^\d([.,]\d+)?E\+\d+$/i

/** Why this text cannot be what the person meant, or null. Lengths and characters are the database's to judge. */
function checkText(text: string, field: ProductColumn): CellProblemCode | null {
  if (field !== 'active') {
    if (text.length > READ_LIMITS.cell) return 'too_long'
    if (!isStorable(text)) return 'invalid_characters'
  }
  if (text.trimStart().startsWith('=')) return 'formula'
  if (DAMAGED.test(text)) return 'damaged_text'
  if ((field === 'sku' || field === 'barcode') && SCIENTIFIC.test(text.trim())) return 'number_cell'
  return null
}

/** The only words for active: sí and no, with or without the accent or capitals. */
function readActive(text: string): boolean | null | undefined {
  const word = text.trim().normalize('NFC').toLowerCase()
  return word === '' ? null : word === 'sí' || word === 'si' ? true : word === 'no' ? false : undefined
}

/**
 * The products of a table: its first row that is not empty names the columns,
 * and the empty ones are skipped. Texts go on exactly as they are.
 */
export function readTable(rows: SourceRow[], maxRows: number): ReadRow[] {
  const filled = rows.filter((row) => !isBlankRow(row))
  if (filled.length === 0) throw new FileProblem('empty_file')
  const [header, ...products] = filled
  const columns = readHeaders(header)
  if (products.length === 0) throw new FileProblem('no_rows')
  if (products.length > maxRows) throw new FileProblem('too_many_rows', { max: maxRows })

  const known = new Set(columns.values())
  return products.map(({ row, line, width, cells }) => {
    const isCsv = line !== undefined
    const place = { row, ...(isCsv && line !== row ? { line } : {}) }
    const extra = [...cells].find(([column, cell]) => !known.has(column) && !isBlank(cell))
    if (extra || (isCsv && width !== header.width)) {
      return {
        ...place,
        values: { sku: 0, name: 0, barcode: 0, active: 0 },
        problems: [{ field: 'row', code: 'columns', ...(extra && !isCsv ? { cell: columnName(extra[0]) + row } : {}) }],
      }
    }

    const problems: CellProblem[] = []
    const read = (field: ProductColumn): string | 0 => {
      const column = columns.get(field)!
      const cell = cells.get(column) ?? { text: '' }
      const problem = 'problem' in cell ? cell.problem : checkText(cell.text, field)
      if (!problem && 'text' in cell) return cell.text
      problems.push({ field, code: problem!, ...(isCsv ? {} : { cell: columnName(column) + row }) })
      return 0
    }
    const [sku, name, barcode, activeText] = COLUMNS.map(read)
    let active = activeText === 0 ? 0 as const : readActive(activeText)
    if (active === undefined) {
      problems.push({ field: 'active', code: 'not_yes_no', ...(isCsv ? {} : { cell: columnName(columns.get('active')!) + row }) })
      active = 0
    }
    return { ...place, values: { sku, name, barcode: barcode !== 0 && trimSpaces(barcode) === '' ? null : barcode, active }, problems }
  })
}

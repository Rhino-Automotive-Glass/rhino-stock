import { CsvError, parse } from 'csv-parse/sync'
import { READ_LIMITS, type Watch } from './limits.ts'
import { FileProblem } from './problems.ts'
import type { SourceRow } from './table.ts'

/** UTF-8 and nothing else: another encoding would damage accents without a sign. */
function decode(bytes: Uint8Array): string {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (!text.includes('\0')) return text
  } catch {
    // Below, like text with zero bytes: UTF-16, Windows-1252, not text at all.
  }
  throw new FileProblem('not_utf8')
}

/**
 * The records of a CSV (RFC 4180: commas, quotes, quotes doubled inside, line
 * breaks inside quotes; CRLF, LF or CR between records). A record is one row
 * of a spreadsheet, empty lines too, so `row` is the number Excel shows; `line`
 * is the line of the text file where it starts.
 */
export function readCsv(bytes: Uint8Array, watch: Watch): SourceRow[] {
  const text = decode(bytes)
  const rows: SourceRow[] = []
  let line = 1
  try {
    parse(text, {
      delimiter: ',',
      record_delimiter: ['\r\n', '\n', '\r'],
      relax_column_count: true, // counted in table.ts, with the row number
      max_record_size: READ_LIMITS.record,
      on_record: (record: string[]) => {
        if (rows.length >= READ_LIMITS.lines) throw new FileProblem('too_many_lines', { max: READ_LIMITS.lines })
        watch()
        rows.push({
          row: rows.length + 1,
          line,
          width: record.length,
          cells: new Map(record.map((cell, column) => [column, { text: cell }])),
        })
        // Counted here: the parser takes a CRLF inside quotes for two lines.
        line += record.reduce((breaks, cell) => breaks + (cell.match(/\r\n|\r|\n/g)?.length ?? 0), 1)
        return null
      },
    })
  } catch (error) {
    if (error instanceof CsvError) throw new FileProblem('bad_quotes', { line })
    throw error
  }
  return rows
}

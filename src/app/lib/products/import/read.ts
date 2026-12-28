import { readCsv } from './csv.ts'
import { startWatch, type Watch } from './limits.ts'
import { FileProblem } from './problems.ts'
import { readTable, type ReadRow } from './table.ts'
import { readXlsx } from './xlsx.ts'

export const FORMATS = ['csv', 'xlsx'] as const
export type FileFormat = (typeof FORMATS)[number]

const startsWith = (bytes: Uint8Array, ...start: number[]) => start.every((byte, index) => bytes[index] === byte)

/** What the first bytes say, whatever the name of the file. */
function checkContent(format: FileFormat, bytes: Uint8Array) {
  // Excel 97-2003 and workbooks with a password share this container.
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw new FileProblem('old_or_locked')
  const isZip = startsWith(bytes, 0x50, 0x4b)
  if (isZip !== (format === 'xlsx')) {
    // "PK…" may also start the text of a CSV; a zip goes on with these.
    if (format === 'xlsx' || startsWith(bytes, 0x50, 0x4b, 3, 4) || startsWith(bytes, 0x50, 0x4b, 5, 6)) {
      throw new FileProblem('renamed')
    }
  }
}

/**
 * The products of a file, with the row where each one is and what could not be
 * read. Throws `FileProblem` when the file as a whole cannot be trusted. It
 * validates no product: the database does, for one product and for a file alike.
 */
export async function readProductFile(
  format: FileFormat,
  bytes: Uint8Array,
  maxRows: number,
  watch: Watch = startWatch()
): Promise<ReadRow[]> {
  if (bytes.byteLength === 0) throw new FileProblem('empty_file')
  checkContent(format, bytes)
  return readTable(format === 'csv' ? readCsv(bytes, watch) : await readXlsx(bytes, watch), maxRows)
}

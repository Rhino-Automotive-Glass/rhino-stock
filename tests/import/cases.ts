// Files that the import must refuse whole, and what it must say of each. Made
// here, small and harmless: used by the unit tests of the reader and, through
// the real route, by the API tests.
import {
  inlineCell, relationship, relationships, workbook, workbookParts, zip, zipParts, type Cell, type Sheet,
} from '../../scripts/xlsx-writer.ts'
import type { FileProblemCode } from '../../src/types/products.ts'

export const HEADERS = ['sku', 'name', 'barcode', 'active']
export const csv = (...lines: string[]) => Buffer.from(lines.join('\r\n'))
export const sheet = (rows: Cell[][], more: Partial<Sheet> = {}): Sheet => ({ name: 'Productos', rows: [HEADERS, ...rows], ...more })
export const book = (rows: Cell[][], more: Partial<Sheet> = {}) => workbook([sheet(rows, more)])

const ROW = ['IMP-1', 'Uno', '', 'sí']
const raw = (xml: string): Cell => ({ xml })

/** A good workbook with some of its files changed or added. */
function changed(change: (parts: Map<string, string>) => void, sheets = [sheet([ROW])]) {
  const parts = workbookParts(sheets)
  change(parts)
  return zipParts(parts)
}
const replace = (parts: Map<string, string>, name: string, from: string, to: string) => {
  const text = parts.get(name)!
  if (!text.includes(from)) throw new Error(`${name} has no ${from}`)
  parts.set(name, text.replace(from, to))
}
const SHEET = 'xl/worksheets/sheet1.xml'
const TYPES = '[Content_Types].xml'

export interface BadFile {
  name: string
  format: 'csv' | 'xlsx'
  bytes: () => Uint8Array
  problem: FileProblemCode
  /** In the message the person sees. */
  says?: RegExp
}

export const BAD_FILES: BadFile[] = [
  // Not what they say they are
  { name: 'an empty file', format: 'csv', bytes: () => csv(''), problem: 'empty_file' },
  { name: 'only a byte order mark', format: 'csv', bytes: () => csv('\uFEFF'), problem: 'empty_file' },
  { name: 'only blank lines', format: 'csv', bytes: () => csv('', ' , ,', ''), problem: 'empty_file' },
  { name: 'a workbook renamed to .csv', format: 'csv', bytes: () => book([ROW]), problem: 'renamed' },
  { name: 'a CSV renamed to .xlsx', format: 'xlsx', bytes: () => csv(HEADERS.join(), ROW.join()), problem: 'renamed' },
  {
    name: 'an old .xls or a workbook with a password',
    format: 'xlsx',
    bytes: () => Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]),
    problem: 'old_or_locked',
    says: /contraseña/,
  },

  // Encodings and quotes
  { name: 'Windows-1252', format: 'csv', bytes: () => Buffer.from('sku,name,barcode,active\r\nA,Ca\xf1\xf3n,,s\xed', 'latin1'), problem: 'not_utf8' },
  { name: 'UTF-16', format: 'csv', bytes: () => Buffer.from(`\uFEFF${HEADERS.join()}\r\nA,B,,no`, 'utf16le'), problem: 'not_utf8' },
  { name: 'an overlong UTF-8 sequence', format: 'csv', bytes: () => Buffer.concat([csv(HEADERS.join(), 'A'), Buffer.from([0xc0, 0xaf]), csv(',,,no')]), problem: 'not_utf8' },
  { name: 'a quotation mark inside a plain cell', format: 'csv', bytes: () => csv(HEADERS.join(), 'A,vidrio 3" claro,,no'), problem: 'bad_quotes', says: /línea 2/ },
  { name: 'a quotation mark that never closes', format: 'csv', bytes: () => csv(HEADERS.join(), 'A,,,no', 'B,"sin cerrar,,no', 'C,,,no'), problem: 'bad_quotes', says: /línea 3/ },
  { name: 'text after a closing quotation mark', format: 'csv', bytes: () => csv(HEADERS.join(), 'A,"dos"tres,,no'), problem: 'bad_quotes' },
  { name: 'a record without end', format: 'csv', bytes: () => csv(HEADERS.join(), `A,"${'x\n'.repeat(15_000)}",,no`), problem: 'bad_quotes' },
  { name: 'semicolons', format: 'csv', bytes: () => csv('sku;name;barcode;active', 'A;B;;no'), problem: 'wrong_separator', says: /comas/ },
  { name: 'tabs', format: 'csv', bytes: () => csv('sku\tname\tbarcode\tactive', 'A\tB\t\tno'), problem: 'wrong_separator' },

  // Headers
  { name: 'a missing header', format: 'csv', bytes: () => csv('sku,name,active', 'A,B,no'), problem: 'headers', says: /Falta: barcode\./ },
  { name: 'an unknown header', format: 'csv', bytes: () => csv('sku,name,barcode,active,price', 'A,B,,no,10'), problem: 'headers', says: /Sobra: price\./ },
  { name: 'an id column', format: 'xlsx', bytes: () => workbook([{ name: 'Productos', rows: [['id', ...HEADERS], ['1', ...ROW]] }]), problem: 'headers', says: /Sobra: id\./ },
  { name: 'a repeated header', format: 'csv', bytes: () => csv('sku,name,barcode,active,SKU', 'A,B,,no,C'), problem: 'headers', says: /Está repetido: sku\./ },
  { name: 'a repeated header in a workbook', format: 'xlsx', bytes: () => workbook([{ name: 'Productos', rows: [[...HEADERS, 'name'], ROW] }]), problem: 'headers', says: /repetido: name/ },
  { name: 'no headers', format: 'csv', bytes: () => csv('A,B,,no', 'C,D,,no'), problem: 'headers' },
  { name: 'only headers', format: 'csv', bytes: () => csv(HEADERS.join(), '', ',,,'), problem: 'no_rows' },
  { name: 'only headers in a workbook', format: 'xlsx', bytes: () => book([]), problem: 'no_rows' },

  // Workbooks that are broken or are something else
  { name: 'a workbook cut in half', format: 'xlsx', bytes: () => book([ROW]).subarray(0, 900), problem: 'corrupt_workbook' },
  { name: 'a zip that is not a workbook', format: 'xlsx', bytes: () => zip([{ name: 'hola.txt', data: 'hola' }]), problem: 'corrupt_workbook' },
  { name: 'broken XML', format: 'xlsx', bytes: () => changed((parts) => replace(parts, SHEET, '</sheetData>', '')), problem: 'corrupt_workbook' },
  { name: 'XML entities', format: 'xlsx', bytes: () => changed((parts) => replace(parts, SHEET, '<worksheet', '<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><worksheet')), problem: 'corrupt_workbook' },
  { name: 'a file name that leaves the zip', format: 'xlsx', bytes: () => zip([...workbookParts([sheet([ROW])])].map(([name, data]) => ({ name, data })).concat({ name: '../../x', data: 'x' })), problem: 'corrupt_workbook' },
  { name: 'two files with one name', format: 'xlsx', bytes: () => zip([...workbookParts([sheet([ROW])])].map(([name, data]) => ({ name, data })).concat({ name: 'XL/workbook.xml', data: '<workbook/>' })), problem: 'corrupt_workbook' },
  { name: 'rows out of order', format: 'xlsx', bytes: () => changed((parts) => replace(parts, SHEET, '<row r="2">', '<row r="1">')), problem: 'corrupt_workbook' },
  { name: 'a shared string that does not exist', format: 'xlsx', bytes: () => book([[raw('<c r="A2" t="s"><v>7</v></c>'), 'B', null, 'no']]), problem: 'corrupt_workbook' },
  { name: 'a file that says it is encrypted', format: 'xlsx', bytes: () => zip([...workbookParts([sheet([ROW])])].map(([name, data]) => ({ name, data, claims: { flags: 0x801 } }))), problem: 'old_or_locked' },
  { name: 'a template type', format: 'xlsx', bytes: () => changed((parts) => replace(parts, TYPES, 'sheet.main+xml', 'template.main+xml')), problem: 'unsupported_workbook' },
  { name: 'a binary workbook', format: 'xlsx', bytes: () => changed((parts) => parts.set('xl/workbook.bin', 'x')), problem: 'unsupported_workbook' },
  { name: 'a chart sheet', format: 'xlsx', bytes: () => changed((parts) => replace(parts, 'xl/_rels/workbook.xml.rels', 'relationships/worksheet"', 'relationships/chartsheet"')), problem: 'unsupported_workbook' },

  // What a file that asks for too much looks like
  { name: 'a zip that expands to far more than it weighs', format: 'xlsx', bytes: () => changed((parts) => parts.set('xl/media/zeros.bin', '0'.repeat(17_000_000))), problem: 'too_expanded' },
  { name: 'a zip that lies about how much it expands', format: 'xlsx', bytes: () => zip([...workbookParts([sheet([ROW])])].map(([name, data]) => ({ name, data, claims: name === SHEET ? { size: 10 } : {} }))), problem: 'corrupt_workbook' },
  { name: 'a zip with hundreds of files', format: 'xlsx', bytes: () => changed((parts) => { for (let n = 0; n < 300; n++) parts.set(`xl/media/${n}.bin`, '') }), problem: 'too_expanded' },
  { name: 'more lines than can be read', format: 'csv', bytes: () => csv(HEADERS.join(), ROW.join(), '\n'.repeat(10_001)), problem: 'too_many_lines' },
  { name: 'more rows than can be read', format: 'xlsx', bytes: () => changed((parts) => replace(parts, SHEET, '</sheetData>', `${Array.from({ length: 10_000 }, (_, n) => `<row r="${n + 3}"/>`).join('')}</sheetData>`)), problem: 'too_many_lines' },
  { name: '1001 products', format: 'csv', bytes: () => csv(HEADERS.join(), ...Array.from({ length: 1001 }, (_, n) => `IMP-${n},,,no`)), problem: 'too_many_rows', says: /1,?000 productos/ },
  { name: '1001 products in a workbook', format: 'xlsx', bytes: () => book(Array.from({ length: 1001 }, (_, n) => [`IMP-${n}`, null, null, 'no'])), problem: 'too_many_rows' },

  // Which sheet?
  { name: 'two sheets with products', format: 'xlsx', bytes: () => workbook([sheet([ROW]), sheet([ROW], { name: 'Más' })]), problem: 'sheets', says: /Productos, Más/ },
  { name: 'only instructions', format: 'xlsx', bytes: () => workbook([sheet([ROW], { name: 'Instrucciones' })]), problem: 'sheets' },
  { name: 'a hidden sheet', format: 'xlsx', bytes: () => workbook([sheet([ROW]), sheet([ROW], { name: 'Vieja', state: 'hidden' })]), problem: 'hidden', says: /Vieja/ },
  { name: 'a very hidden sheet', format: 'xlsx', bytes: () => workbook([sheet([ROW]), sheet([ROW], { name: 'Oculta', state: 'veryHidden' })]), problem: 'hidden', says: /Oculta/ },
  { name: 'a hidden row', format: 'xlsx', bytes: () => book([ROW, ['IMP-2', '', '', 'no']], { rowAttributes: { 3: 'hidden="1"' } }), problem: 'hidden', says: /fila 3/ },
  { name: 'a hidden column', format: 'xlsx', bytes: () => book([ROW], { before: '<cols><col min="2" max="2" hidden="1"/></cols>' }), problem: 'hidden', says: /columna B/ },
  { name: 'merged cells', format: 'xlsx', bytes: () => book([ROW], { after: '<mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>' }), problem: 'merged', says: /A2:A3/ },

  // What could run, or read something else
  { name: 'a formula', format: 'xlsx', bytes: () => book([[raw('<c r="A2"><f>1+1</f></c>'), 'B', null, 'no']]), problem: 'formula', says: /celda A2/ },
  { name: 'a formula with its last result', format: 'xlsx', bytes: () => book([['A', raw('<c r="B2" t="str"><f>CONCAT("a","b")</f><v>ab</v></c>'), null, 'no']]), problem: 'formula', says: /celda B2/ },
  { name: 'a shared formula', format: 'xlsx', bytes: () => book([['A', raw('<c r="B2" t="str"><f t="shared" si="0"/><v>ab</v></c>'), null, 'no']]), problem: 'formula' },
  { name: 'a formula in the instructions', format: 'xlsx', bytes: () => workbook([sheet([ROW]), { name: 'Instrucciones', rows: [[raw('<c r="A1"><f>NOW()</f><v>1</v></c>')]] }]), problem: 'formula' },
  { name: 'macros', format: 'xlsx', bytes: () => changed((parts) => parts.set('xl/vbaProject.bin', 'not a real one')), problem: 'macros' },
  { name: 'a macro workbook renamed to .xlsx', format: 'xlsx', bytes: () => changed((parts) => replace(parts, TYPES, `${'application/vnd.openxmlformats-officedocument.spreadsheetml'}.sheet.main+xml`, 'application/vnd.ms-excel.sheet.macroEnabled.main+xml')), problem: 'macros' },
  { name: 'a link to another workbook', format: 'xlsx', bytes: () => changed((parts) => parts.set('xl/externalLinks/externalLink1.xml', '<externalLink/>')), problem: 'external' },
  { name: 'a data connection', format: 'xlsx', bytes: () => changed((parts) => parts.set('xl/connections.xml', '<connections/>')), problem: 'external' },
  {
    name: 'a link to a page',
    format: 'xlsx',
    bytes: () => changed((parts) => parts.set('xl/worksheets/_rels/sheet1.xml.rels', relationships([relationship('rId1', 'hyperlink', 'https://example.test/', ' TargetMode="External"')]))),
    problem: 'external',
    says: /vínculos a páginas/,
  },
]

/** A row that cannot be read, among good ones: listed with its place, and nothing is imported. */
export const BAD_CELLS: { name: string; cells: Cell[]; field: string; code: string; cell: string }[] = [
  { name: 'a number', cells: [raw('<c r="A3"><v>123</v></c>'), 'B', null, 'no'], field: 'sku', code: 'number_cell', cell: 'A3' },
  { name: 'a number shown with zeros by its format', cells: [raw('<c r="A3" s="1"><v>123</v></c>'), 'B', null, 'no'], field: 'sku', code: 'number_cell', cell: 'A3' },
  { name: 'a long barcode as a number', cells: ['IMP-2', 'B', raw('<c r="C3"><v>7.50123456789E+12</v></c>'), 'no'], field: 'barcode', code: 'number_cell', cell: 'C3' },
  { name: 'a date', cells: [raw('<c r="A3" t="d"><v>2026-01-02</v></c>'), 'B', null, 'no'], field: 'sku', code: 'number_cell', cell: 'A3' },
  { name: 'a number as a name', cells: ['IMP-2', raw('<c r="B3"><v>5</v></c>'), null, 'no'], field: 'name', code: 'number_cell', cell: 'B3' },
  { name: 'TRUE as active', cells: ['IMP-2', 'B', null, raw('<c r="D3" t="b"><v>1</v></c>')], field: 'active', code: 'boolean_cell', cell: 'D3' },
  { name: 'an error of Excel', cells: ['IMP-2', raw('<c r="B3" t="e"><v>#N/A</v></c>'), null, 'no'], field: 'name', code: 'error_cell', cell: 'B3' },
  { name: 'text that is a formula', cells: ['IMP-2', '=HYPERLINK("x")', null, 'no'], field: 'name', code: 'formula', cell: 'B3' },
  { name: 'damaged accents', cells: ['IMP-2', 'CaÃ±Ã³n', null, 'no'], field: 'name', code: 'damaged_text', cell: 'B3' },
  { name: 'another word for active', cells: ['IMP-2', 'B', null, 'true'], field: 'active', code: 'not_yes_no', cell: 'D3' },
  { name: 'something beside the columns', cells: ['IMP-2', 'B', null, 'no', raw(inlineCell('F3', 'nota'))], field: 'row', code: 'columns', cell: 'F3' },
]

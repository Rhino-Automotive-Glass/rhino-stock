// Writes small .xlsx files: the import template (scripts/import-templates.ts)
// and the good and bad workbooks of the import tests. Not part of the app.
// The same input gives the same bytes; on every computer only when stored,
// because what deflate writes depends on the version of zlib.
import * as zlib from 'node:zlib'

const crc32 = (zlib as unknown as { crc32: (data: Uint8Array) => number }).crc32

export interface ZipFile {
  name: string
  data: string | Uint8Array
  /** For tests: what the zip says of the file, when it is not true. */
  claims?: { size?: number; flags?: number }
}

/** A zip, dated 1980-01-01, with every file compressed or stored as it is. */
export function zip(files: ZipFile[], isStored = false): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const { name, data, claims = {} } of files) {
    const raw = Buffer.from(data as Uint8Array)
    const packed = isStored ? raw : zlib.deflateRawSync(raw, { level: 9 })
    const nameBytes = Buffer.from(name)
    // From "version needed" to "extra length": the same in both headers.
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(claims.flags ?? 0x800, 2)
    common.writeUInt16LE(isStored ? 0 : 8, 4)
    common.writeUInt16LE(0x21, 8)
    common.writeUInt32LE(crc32(raw), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(claims.size ?? raw.length, 18)
    common.writeUInt16LE(nameBytes.length, 22)
    local.push(Buffer.from('PK\x03\x04', 'latin1'), common, nameBytes, packed)

    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, nameBytes)
    offset += 4 + common.length + nameBytes.length + packed.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

export const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A cell: its text, or its XML as it goes in the sheet. */
export type Cell = string | { xml: string } | null

export interface Sheet {
  name: string
  rows: Cell[][]
  state?: 'hidden' | 'veryHidden'
  /** XML before and after <sheetData>, in the order of the standard. */
  before?: string
  after?: string
  /** Attributes of a row, by its number. */
  rowAttributes?: Record<number, string>
  /** Style of the cells of a column, and of a row over it. */
  columnStyles?: number[]
  rowStyles?: Record<number, number>
}

export const inlineCell = (reference: string, text: string, style = 0) =>
  `<c r="${reference}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

export const relationships = (items: string[]) =>
  `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${items.join('')}</Relationships>`
export const relationship = (id: string, type: string, target: string, more = '') =>
  `<Relationship Id="${id}" Type="${RELATIONSHIPS}/${type}" Target="${target}"${more}/>`

function sheetXml({ rows, before = '', after = '', rowAttributes = {}, columnStyles = [], rowStyles = {} }: Sheet) {
  const data = rows.map((cells, index) => {
    const row = index + 1
    const inside = cells.map((cell, column) => {
      const reference = String.fromCharCode(65 + column) + row
      if (cell !== null && typeof cell === 'object') return cell.xml
      const style = rowStyles[row] ?? columnStyles[column] ?? 0
      if (cell === null) return style ? `<c r="${reference}" s="${style}"/>` : ''
      return inlineCell(reference, cell, style)
    }).join('')
    return `<row r="${row}"${rowAttributes[row] ? ` ${rowAttributes[row]}` : ''}>${inside}</row>`
  }).join('')
  return `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}">${before}<sheetData>${data}</sheetData>${after}</worksheet>`
}

/** Text (format 49, "@") in style 1; bold on grey in 2; wrapped in 3; bold and large in 4. */
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}">
<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="49" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

const CONTENT = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

/** The files of a workbook, by name, so that a test can change any of them before `zip`. */
export function workbookParts(sheets: Sheet[]): Map<string, string> {
  const parts = new Map<string, string>()
  parts.set('[Content_Types].xml', `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CONTENT}.sheet.main+xml"/>${
    sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${CONTENT}.worksheet+xml"/>`).join('')
  }<Override PartName="/xl/styles.xml" ContentType="${CONTENT}.styles+xml"/></Types>`)
  parts.set('_rels/.rels', relationships([relationship('rId1', 'officeDocument', 'xl/workbook.xml')]))
  parts.set('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><sheets>${
    sheets.map(({ name, state }, index) =>
      `<sheet name="${escapeXml(name)}" sheetId="${index + 1}"${state ? ` state="${state}"` : ''} r:id="rId${index + 1}"/>`).join('')
  }</sheets></workbook>`)
  parts.set('xl/_rels/workbook.xml.rels', relationships([
    ...sheets.map((_, index) => relationship(`rId${index + 1}`, 'worksheet', `worksheets/sheet${index + 1}.xml`)),
    relationship('rIdStyles', 'styles', 'styles.xml'),
  ]))
  parts.set('xl/styles.xml', STYLES)
  sheets.forEach((sheet, index) => parts.set(`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet)))
  return parts
}

export const zipParts = (parts: Map<string, string>, isStored = false) =>
  zip([...parts].map(([name, data]) => ({ name, data })), isStored)

/** A workbook as Excel would save it, with every cell as text. */
export const workbook = (sheets: Sheet[], isStored = false) => zipParts(workbookParts(sheets), isStored)

import sax from 'sax'
import yauzl from 'yauzl'
import { READ_LIMITS, type Watch } from './limits.ts'
import { FileProblem } from './problems.ts'
import { columnName, type SourceCell, type SourceRow } from './table.ts'

/**
 * Reads the text of one sheet of an .xlsx, and refuses whatever a person could
 * not see in it: formulas, hidden rows, other sheets. An .xlsx is a zip of XML
 * files: yauzl opens the zip (and holds every file to the size it declares),
 * sax reads the XML piece by piece. Nothing is evaluated, no link is followed
 * and nothing is written to disk.
 */

/** A sheet with this name explains the template, and is not data. */
const INSTRUCTIONS = 'instrucciones'

const MAIN = ['http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main']
const WORKBOOK_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'

const MACROS = /vbaproject|\/macrosheets\/|\/dialogsheets\/|\/activex\/|\/ctrlprops\//
const OUTSIDE = /\/externallinks\/|\/embeddings\/|\/connections\.xml$|\/querytables\/|\/model\/|\/webextensions\//

interface Tag {
  name: string
  isMain: boolean
  attributes: Record<string, string>
}
interface Reading {
  open?: (tag: Tag) => void
  close?: (name: string) => void
  text?: (text: string) => void
}

const corrupt = () => new FileProblem('corrupt_workbook')

/** The files of the zip, by lower-case name: they do not tell capitals apart. */
class Parts {
  readonly #zip: yauzl.ZipFile
  readonly #entries: Map<string, yauzl.Entry>
  readonly #watch: Watch

  private constructor(zip: yauzl.ZipFile, entries: Map<string, yauzl.Entry>, watch: Watch) {
    this.#zip = zip
    this.#entries = entries
    this.#watch = watch
  }

  static async open(bytes: Uint8Array, watch: Watch): Promise<Parts> {
    const zip = await yauzl.fromBufferPromise(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
      autoClose: false,
      strictFileNames: true,
    })
    if (zip.entryCount > READ_LIMITS.parts) throw new FileProblem('too_expanded')
    const entries = new Map<string, yauzl.Entry>()
    let expanded = 0
    for await (const entry of zip.eachEntry()) {
      watch()
      const name = `/${entry.fileName.toLowerCase()}`
      if (entry.isEncrypted()) throw new FileProblem('old_or_locked')
      if (entries.has(name)) throw corrupt()
      expanded += entry.uncompressedSize
      if (expanded > READ_LIMITS.expanded) throw new FileProblem('too_expanded')
      entries.set(name, entry)
    }
    return new Parts(zip, entries, watch)
  }

  get names() {
    return [...this.#entries.keys()]
  }

  async read(name: string, reading: Reading) {
    const entry = this.#entries.get(name.toLowerCase())
    if (!entry) throw corrupt()

    /** The elements still open; '' for one of another vocabulary, which means nothing here. */
    const stack: string[] = []
    // Strict: XML with an error, or an entity of its own, is refused.
    const parser = sax.parser(true, { xmlns: true, position: false, strictEntities: true } as sax.SAXOptions)
    const fail = () => {
      throw corrupt()
    }
    parser.onerror = fail
    parser.ondoctype = fail
    parser.onopentag = (node) => {
      const { local, uri, attributes } = node as sax.QualifiedTag
      reading.open?.({
        name: local,
        isMain: MAIN.includes(uri),
        attributes: Object.fromEntries(Object.values(attributes).map((one) => [one.local, one.value])),
      })
      stack.push(MAIN.includes(uri) ? local : '')
    }
    parser.onclosetag = () => reading.close?.(stack.pop()!)
    parser.ontext = (text) => reading.text?.(text)
    parser.oncdata = (text) => reading.text?.(text)

    const decoder = new TextDecoder('utf-8', { fatal: true })
    for await (const chunk of await this.#zip.openReadStreamPromise(entry)) {
      this.#watch()
      parser.write(decoder.decode(chunk as Buffer, { stream: true }))
    }
    parser.write(decoder.decode()).close()
  }
}

interface Relationship {
  /** The last word of its type: "worksheet", "sharedStrings", "officeDocument". */
  type: string
  /** The name of the part, from the root of the zip. */
  target: string
}

async function readRelationships(parts: Parts, name: string, base: string): Promise<Map<string, Relationship>> {
  const found = new Map<string, Relationship>()
  await parts.read(name, {
    open: ({ name, attributes: { Id, Type, Target } }) => {
      if (name !== 'Relationship') return
      found.set(Id, { type: Type?.split('/').pop() ?? '', target: new URL(Target, `file://${base}`).pathname })
    },
  })
  return found
}

/** Refuses a workbook that can run something or reaches out of itself, before reading any cell. */
async function checkParts(parts: Parts, workbook: string) {
  if (parts.names.includes('/xl/workbook.bin')) throw new FileProblem('unsupported_workbook')
  if (parts.names.some((name) => MACROS.test(name))) throw new FileProblem('macros')
  if (parts.names.some((name) => OUTSIDE.test(name))) throw new FileProblem('external')

  // Only what the parts in the zip are: some programs list types they do not use.
  const byExtension = new Map<string, string>()
  const byName = new Map<string, string>()
  await parts.read('/[Content_Types].xml', {
    open: ({ name, attributes: { Extension = '', PartName = '', ContentType = '' } }) => {
      if (name === 'Default') byExtension.set(Extension.toLowerCase(), ContentType)
      if (name === 'Override') byName.set(PartName.toLowerCase(), ContentType)
    },
  })
  const typeOf = (name: string) => byName.get(name) ?? byExtension.get(name.split('.').pop()!) ?? ''
  if (parts.names.some((name) => /macro|vba/i.test(typeOf(name)))) throw new FileProblem('macros')
  if (typeOf(workbook.toLowerCase()) !== WORKBOOK_TYPE) throw new FileProblem('unsupported_workbook')

  for (const name of parts.names.filter((one) => one.endsWith('.rels'))) {
    await parts.read(name, {
      open: ({ attributes: { TargetMode, Type = '' } }) => {
        if (TargetMode?.toLowerCase() === 'external') {
          throw new FileProblem('external', { part: Type.endsWith('/hyperlink') ? 'link' : 'data' })
        }
      },
    })
  }
}

/** `_x000D_` is how Excel writes a character that XML cannot hold. */
const unescape = (text: string) =>
  text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)))

/** Collects the text of <t> elements; the reading aid of Japanese text (<rPh>) is not part of it. */
class TextRuns {
  #isIn = false
  #isPhonetic = false
  value = ''

  open(name: string) {
    if (name === 'rPh') this.#isPhonetic = true
    if (name === 't') this.#isIn = !this.#isPhonetic
  }
  close(name: string) {
    if (name === 'rPh') this.#isPhonetic = false
    if (name === 't') this.#isIn = false
  }
  add(text: string) {
    // A little more than a cell may have: enough to see that it has too much.
    if (this.#isIn && this.value.length <= READ_LIMITS.cell * 8) this.value += text
  }
  take() {
    const text = unescape(this.value)
    this.value = ''
    return text
  }
}

async function readSharedStrings(parts: Parts, name: string): Promise<string[]> {
  const strings: string[] = []
  const runs = new TextRuns()
  await parts.read(name, {
    open: (tag) => tag.isMain && runs.open(tag.name),
    text: (text) => runs.add(text),
    close: (name) => {
      runs.close(name)
      if (name === 'si') strings.push(runs.take())
    },
  })
  return strings
}

function readReference(reference: string): { column: number; row: number } {
  const [, letters, row] = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(reference) ?? []
  if (!letters) throw corrupt()
  return { column: [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1, row: Number(row) }
}

const isOn = (value: string | undefined) => value === '1' || value === 'true'

/** The cells with something in them. `strings` null: only looks for formulas. */
async function readSheet(parts: Parts, name: string, strings: string[] | null): Promise<SourceRow[]> {
  const rows: SourceRow[] = []
  const hiddenColumns: [from: number, to: number][] = []
  const inline = new TextRuns()
  let lines = 0
  let row = 0
  let isRowHidden = false
  let column = -1
  let cells: SourceRow['cells'] = new Map()
  let type = ''
  let value = ''
  let isInValue = false
  let isInInline = false

  const readCell = (): SourceCell | null => {
    const text = inline.take()
    if (type !== 'inlineStr' && text !== '') throw corrupt()
    switch (type) {
      case 's': {
        if (value === '') return null
        const shared = /^\d{1,9}$/.test(value) ? strings![Number(value)] : undefined
        if (shared === undefined) throw corrupt()
        return { text: shared }
      }
      case 'inlineStr':
        return { text }
      case 'str':
        return { text: unescape(value) }
      case 'n':
      case 'd':
        return value === '' ? null : { problem: 'number_cell' }
      case 'b':
        return { problem: 'boolean_cell' }
      case 'e':
        return { problem: 'error_cell' }
      default:
        throw corrupt()
    }
  }

  await parts.read(name, {
    open: ({ name, isMain, attributes }) => {
      if (!isMain) return
      if (isInInline) inline.open(name)
      switch (name) {
        case 'col':
          if (isOn(attributes.hidden)) hiddenColumns.push([Number(attributes.min) - 1, Number(attributes.max) - 1])
          break
        case 'row': {
          if (++lines > READ_LIMITS.lines) throw new FileProblem('too_many_lines', { max: READ_LIMITS.lines })
          const next = attributes.r === undefined ? row + 1 : Number(attributes.r)
          if (!Number.isSafeInteger(next) || next <= row) throw corrupt()
          row = next
          isRowHidden = isOn(attributes.hidden)
          column = -1
          cells = new Map()
          break
        }
        case 'c': {
          const at = attributes.r === undefined ? { column: column + 1, row } : readReference(attributes.r)
          if (at.row !== row || at.column <= column) throw corrupt()
          column = at.column
          type = attributes.t ?? 'n'
          value = ''
          break
        }
        case 'f':
          throw new FileProblem('formula', { cell: columnName(Math.max(column, 0)) + row })
        case 'v':
          isInValue = true
          break
        case 'is':
          isInInline = true
          break
        case 'mergeCell':
          if (strings) throw new FileProblem('merged', { cell: attributes.ref ?? '' })
      }
    },
    text: (text) => {
      if (isInValue && value.length <= READ_LIMITS.cell * 8) value += text
      if (isInInline) inline.add(text)
    },
    close: (name) => {
      if (isInInline) inline.close(name)
      if (name === 'v') isInValue = false
      if (name === 'is') isInInline = false
      if (!strings) return
      if (name === 'c') {
        const cell = readCell()
        if (!cell || ('text' in cell && cell.text.trim() === '')) return
        if (isRowHidden) throw new FileProblem('hidden', { row })
        if (hiddenColumns.some(([from, to]) => column >= from && column <= to)) {
          throw new FileProblem('hidden', { column: columnName(column) })
        }
        cells.set(column, cell)
      }
      if (name === 'row' && cells.size > 0) rows.push({ row, cells })
    },
  })
  return rows
}

/** The rows of the only sheet with products. */
export async function readXlsx(bytes: Uint8Array, watch: Watch): Promise<SourceRow[]> {
  try {
    const parts = await Parts.open(bytes, watch)
    const root = [...(await readRelationships(parts, '/_rels/.rels', '/')).values()]
    const workbook = root.find(({ type }) => type === 'officeDocument')?.target
    if (!workbook) throw corrupt()
    await checkParts(parts, workbook)
    const folder = workbook.slice(0, workbook.lastIndexOf('/') + 1)
    const related = await readRelationships(parts, `${folder}_rels/${workbook.slice(folder.length)}.rels`, folder)

    const sheets: { name: string; isVisible: boolean; part: Relationship }[] = []
    await parts.read(workbook, {
      open: ({ name, isMain, attributes }) => {
        if (!isMain || name !== 'sheet') return
        const part = related.get(attributes.id)
        if (!part || attributes.name === undefined) throw corrupt()
        sheets.push({ name: attributes.name, isVisible: (attributes.state ?? 'visible') === 'visible', part })
      },
    })

    const short = (names: { name: string }[]) => names.slice(0, 5).map(({ name }) => name.slice(0, 40))
    const hidden = sheets.filter(({ isVisible }) => !isVisible)
    if (hidden.length > 0) throw new FileProblem('hidden', { sheets: short(hidden) })
    const isInstructions = ({ name }: { name: string }) => name.trim().toLowerCase() === INSTRUCTIONS
    const data = sheets.filter((sheet) => !isInstructions(sheet))
    if (data.length !== 1) throw new FileProblem('sheets', { names: short(sheets) })
    if (sheets.some(({ part }) => part.type !== 'worksheet')) throw new FileProblem('unsupported_workbook')

    for (const { part } of sheets.filter(isInstructions)) await readSheet(parts, part.target, null)
    const shared = [...related.values()].find(({ type }) => type === 'sharedStrings')
    const strings = shared ? await readSharedStrings(parts, shared.target) : []
    return await readSheet(parts, data[0].part.target, strings)
  } catch (error) {
    if (error instanceof FileProblem) throw error
    // The zip, its sizes, the encoding or the XML are wrong. The reason may
    // quote the file, so it goes no further.
    throw corrupt()
  }
}

import type { FileProblemCode } from '@/types/products'

/** Numbers, cells and names that the message of a problem needs. */
export type ProblemDetails = Record<string, string | number | string[]>

/**
 * The whole file is refused: it cannot be read without guessing. Problems of
 * one cell are not this: they are listed with their row, all at once.
 */
export class FileProblem extends Error {
  readonly code: FileProblemCode
  readonly details: ProblemDetails

  constructor(code: FileProblemCode, details: ProblemDetails = {}) {
    // Never a value of the file: messages end up in logs.
    super(`Product file refused: ${code}`)
    this.code = code
    this.details = details
  }
}

export const TOO_LARGE: readonly FileProblemCode[] = ['too_large', 'too_expanded']

const number = (value: unknown) => Number(value).toLocaleString('es-MX')
const list = (value: unknown) => (value as string[]).join(', ')
const TEMPLATE = 'Copia tus productos a la plantilla y vuelve a intentar.'

const MESSAGES: Record<FileProblemCode, (details: ProblemDetails) => string> = {
  wrong_type: () => 'Elige un archivo de Excel (.xlsx) o CSV (.csv).',
  empty_file: () => 'El archivo está vacío.',
  too_large: ({ max }) => `El archivo pesa más de ${number(Number(max) / 1_000_000)} MB. Divídelo en varios.`,
  renamed: () =>
    'El contenido del archivo no corresponde a su extensión. Cambiarle el nombre no lo convierte: ábrelo y guárdalo como .xlsx o como CSV UTF-8.',
  old_or_locked: () =>
    'Es un Excel antiguo (.xls) o tiene contraseña. En Excel, quita la contraseña y guárdalo como «Libro de Excel (.xlsx)».',
  not_utf8: () => 'El archivo CSV no está en UTF-8, así que los acentos llegarían dañados. En Excel, guárdalo como «CSV UTF-8».',
  bad_quotes: ({ line }) =>
    `Hay comillas mal puestas en la línea ${line}. Un texto con comas o comillas va entre comillas, y cada comilla de adentro se escribe dos veces.`,
  wrong_separator: () => 'Las columnas no están separadas con comas. Guarda el archivo como CSV delimitado por comas.',
  corrupt_workbook: () => 'El archivo de Excel está dañado o incompleto. Ábrelo en Excel, guárdalo de nuevo y vuelve a intentar.',
  unsupported_workbook: () => `Este tipo de libro no se puede importar. Guárdalo como «Libro de Excel (.xlsx)». ${TEMPLATE}`,
  macros: () => 'El libro tiene macros. Guárdalo como «Libro de Excel (.xlsx)», sin macros.',
  external: ({ part }) =>
    part === 'link'
      ? `El libro tiene vínculos a páginas o a otros archivos. Quítalos. ${TEMPLATE}`
      : `El libro usa datos de otros archivos. ${TEMPLATE}`,
  hidden: ({ sheets, row, column }) =>
    sheets
      ? `El libro tiene hojas ocultas: ${list(sheets)}. Bórralas o muéstralas, para importar solo lo que ves.`
      : row
        ? `La fila ${row} está oculta o filtrada y tiene datos. Muestra todas las filas, o borra las que no quieres importar.`
        : `La columna ${column} está oculta y tiene datos. Muéstrala o bórrala.`,
  sheets: ({ names }) =>
    `El libro debe tener una sola hoja con productos; tiene: ${list(names)}. Deja solo una, o copia tus productos a la plantilla.`,
  merged: ({ cell }) => `Hay celdas combinadas (${cell}). Sepáralas: cada producto va en su fila y cada dato en su celda.`,
  formula: ({ cell }) => `La celda ${cell} tiene una fórmula. Copia las celdas y pégalas como valores, sin fórmulas.`,
  too_expanded: () => `El libro tiene demasiado contenido. ${TEMPLATE}`,
  too_many_lines: ({ max }) => `La hoja tiene más de ${number(max)} filas, contando las vacías. ${TEMPLATE}`,
  too_many_rows: ({ max }) => `El archivo tiene más de ${number(max)} productos. Divídelo: cada archivo se importa por separado.`,
  too_much_text: () => 'El archivo tiene demasiado texto para importarlo de una vez. Divídelo en varios.',
  too_slow: () => `Tardó demasiado en leerse. ${TEMPLATE}`,
  headers: ({ missing, unknown, repeated }) =>
    [
      'La primera fila debe tener exactamente estos encabezados: sku, name, barcode, active.',
      (missing as string[]).length > 0 && `Falta: ${list(missing)}.`,
      (unknown as string[]).length > 0 && `Sobra: ${list(unknown)}.`,
      (repeated as string[]).length > 0 && `Está repetido: ${list(repeated)}.`,
    ].filter(Boolean).join(' '),
  no_rows: () => 'El archivo solo tiene encabezados. Agrega al menos un producto.',
}

/** What is wrong with the file and how to fix it, ready to show. */
export const describeFileProblem = ({ code, details }: Pick<FileProblem, 'code' | 'details'>) => MESSAGES[code](details)

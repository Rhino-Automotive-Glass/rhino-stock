import { describeFieldError } from '../values.ts'
import type { ImportError, ImportRow, ImportTotals, ProductLimits } from '@/types/products'

/** The columns as the rest of the app calls them. */
const FIELDS: Record<string, string> = {
  sku: 'Código', name: 'Nombre', barcode: 'Código de barras', active: 'Activo', row: 'Fila',
}
export const fieldLabel = (field: string) => FIELDS[field] ?? 'Dato'

/** Where a spreadsheet, or a text editor, has it. */
export const placeOf = ({ row, line }: Pick<ImportRow, 'row' | 'line'>) =>
  `Fila ${row}${line === undefined ? '' : ` (línea ${line} del texto)`}`

const RETYPE = 'Da formato de Texto a la celda y vuelve a escribir el dato: cambiar solo el formato no lo recupera.'

/** What is wrong with a cell and how to fix it in the file. */
export function describeImportError(error: ImportError, limits: ProductLimits): string {
  const { field, code, cell } = error
  switch (code) {
    case 'number_cell':
      return cell
        ? `Es un número o una fecha, no texto: Excel pudo quitarle ceros o cifras. ${RETYPE}`
        : 'Excel lo convirtió en número y se perdieron cifras. Escribe el código completo; es más seguro usar la plantilla de Excel.'
    case 'boolean_cell':
      return field === 'active' ? 'Escribe sí o no, como texto.' : `Excel lo tomó como VERDADERO o FALSO. ${RETYPE}`
    case 'error_cell':
      return 'La celda tiene un error de Excel, como #N/A. Escribe el dato.'
    case 'formula':
      return 'Empieza con «=», como una fórmula. Escribe solo el dato.'
    case 'damaged_text':
      return 'Los acentos llegaron dañados: el archivo se guardó con otra codificación. Corrige el texto y guárdalo como CSV UTF-8 o .xlsx.'
    case 'not_yes_no':
      return 'Escribe sí o no.'
    case 'columns':
      return cell
        ? 'Hay un dato en una columna sin encabezado. Bórralo o ponlo en su columna.'
        : 'No tiene las mismas columnas que los encabezados. Revisa si falta o sobra una coma; un texto con comas va entre comillas.'
    case 'required':
      return field === 'active' ? 'No puede quedar vacío: escribe sí o no.' : 'Falta el código del producto.'
    case 'duplicate_in_batch':
      return field === 'sku'
        ? `El mismo código está en varias filas; la primera es la ${error.first_row}. Deja solo una. Mayúsculas y minúsculas son lo mismo.`
        : `El mismo código de barras está en varias filas; la primera es la ${error.first_row}. Cada uno es de un solo producto.`
    default:
      return describeFieldError(error, limits)
  }
}

const some = (count: number, one: string, many: string) =>
  count === 0 ? [] : [`${count.toLocaleString('es-MX')} ${count === 1 ? one : many}`]

/** "3 productos nuevos y 1 que cambia". */
export const describeResult = ({ create, update }: ImportTotals) =>
  [...some(create, 'producto nuevo', 'productos nuevos'), ...some(update, 'que cambia', 'que cambian')].join(' y ')

/** What a person should look at twice, among the products that change. */
export const describeLosses = ({ deactivate, clear_name, clear_barcode }: ImportTotals) => [
  ...some(deactivate, 'se desactiva: ya no se podrá elegir al imprimir', 'se desactivan: ya no se podrán elegir al imprimir'),
  ...some(clear_name, 'pierde su nombre', 'pierden su nombre'),
  ...some(clear_barcode, 'pierde su código de barras', 'pierden su código de barras'),
]
export const describeReactivated = ({ activate }: ImportTotals) =>
  some(activate, 'se reactiva: se podrá elegir otra vez', 'se reactivan: se podrán elegir otra vez')

/** Text that a spreadsheet will show and not run, in quotes when a CSV needs them. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r＝＋－＠]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Every error with its place, to correct the file with this list beside it. Made in the browser. */
export function errorsCsv(rows: ImportRow[], limits: ProductLimits): string {
  const lines = [['Fila', 'Celda', 'Código', 'Dato', 'Qué corregir']]
  for (const { row, sku, errors } of rows) {
    for (const error of errors) {
      lines.push([String(row), error.cell ?? '', sku ?? '', fieldLabel(error.field), describeImportError(error, limits)])
    }
  }
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`
}

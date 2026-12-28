// The templates of "Importar productos", with made-up products:
//
//   node scripts/import-templates.ts          writes public/plantillas/importar-productos.{csv,xlsx}
//
// Run it after changing this file, and commit the two files. A test
// (src/app/lib/products/import/templates.test.ts) fails while they differ, and
// reads both with the real importer.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { workbook } from './xlsx-writer.ts'

/** As the database has them (`stock_product_admin_capabilities`); an API test compares them. */
export const TEMPLATE_LIMITS = { rows: 1000, sku: 64, name: 300, barcode: 64 }

export const EXAMPLES = [
  ['sku', 'name', 'barcode', 'active'],
  ['000123', 'EJEMPLO: con ceros, es otro producto que 123', '0750000000017', 'sí'],
  ['123', 'EJEMPLO: sin código de barras, "chico"', '', 'sí'],
  ['EJEMPLO-A', '', '', 'no'],
]

const { rows, sku, name, barcode } = TEMPLATE_LIMITS
const INSTRUCTIONS: string[][] = [
  ['Cómo llenar la hoja Productos'],
  ['Un producto por fila. Borra las filas de EJEMPLO antes de importar. No cambies los encabezados.'],
  [],
  ['Columna', 'Qué escribir', 'Si la dejas vacía'],
  ['sku', `El código, hasta ${sku} caracteres. Si ya existe, la fila cambia ese producto; si no, lo agrega. Mayúsculas y minúsculas son lo mismo: abc-1 es ABC-1.`, 'No se puede.'],
  ['name', `El nombre, hasta ${name} caracteres.`, 'El producto queda sin nombre, aunque ya tuviera uno.'],
  ['barcode', `El código de barras, hasta ${barcode} caracteres. No se repite entre productos.`, 'El producto queda sin código de barras, aunque ya tuviera uno.'],
  ['active', 'sí = se puede elegir al imprimir etiquetas. no = ya no se puede elegir. Ninguna otra palabra.', 'No se puede: escribe sí o no.'],
  [],
  ['Ceros a la izquierda', '000123 y 123 son dos productos distintos. Las celdas ya tienen formato de Texto para conservar los ceros. Si pegas códigos, pégalos solo como valores.'],
  ['«Es un número»', 'Excel guardó el código como número y pudo quitarle ceros. Da formato de Texto a la celda y vuelve a escribir el código: cambiar solo el formato no los recupera.'],
  ['Productos que no están aquí', 'No cambian. Importar nunca borra ni desactiva lo que falta en el archivo.'],
  ['Errores', 'La app dice la fila, la celda y qué corregir. Corrige el archivo, guárdalo y vuelve a elegirlo. Mientras haya un error no se importa nada.'],
  ['No uses', 'Fórmulas, celdas combinadas, filas o columnas ocultas, vínculos, macros ni más hojas. Esta hoja, Instrucciones, no se importa.'],
  ['Tamaño', `Hasta ${rows.toLocaleString('es-MX')} productos por archivo.`],
]

export function templateCsv(): Buffer {
  const cell = (text: string) => (/[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)
  // The mark at the start tells Excel that it is UTF-8.
  return Buffer.from(`\uFEFF${EXAMPLES.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`)
}

export function templateXlsx(): Buffer {
  const validation = (range: string, title: string, prompt: string, more = '') =>
    `<dataValidation ${more || 'type="none"'} allowBlank="1" showInputMessage="1" promptTitle="${title}" prompt="${prompt}" sqref="${range}">${
      more ? '<formula1>"sí,no"</formula1>' : ''}</dataValidation>`
  return workbook([
    {
      name: 'Productos',
      rows: EXAMPLES.map((row) => row.map((text) => text || null)),
      columnStyles: [1, 1, 1, 1],
      rowStyles: { 1: 2 },
      before:
        '<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
        '<cols><col min="1" max="1" width="24" style="1" customWidth="1"/><col min="2" max="2" width="52" style="1" customWidth="1"/><col min="3" max="3" width="24" style="1" customWidth="1"/><col min="4" max="4" width="10" style="1" customWidth="1"/></cols>',
      after: `<dataValidations count="4">${[
        validation(`A2:A${rows + 1}`, 'sku', 'El código, con sus ceros. 000123 y 123 son distintos.'),
        validation(`B2:B${rows + 1}`, 'name', 'El nombre. Vacío: el producto queda sin nombre.'),
        validation(`C2:C${rows + 1}`, 'barcode', 'El código de barras. Vacío: queda sin código de barras.'),
        validation(`D2:D${rows + 1}`, 'active', 'sí = activo, no = inactivo. No puede quedar vacío.', 'type="list"'),
      ].join('')}</dataValidations>`,
    },
    {
      name: 'Instrucciones',
      rows: INSTRUCTIONS,
      columnStyles: [3, 3, 3],
      rowStyles: { 1: 4, 2: 1, 4: 2 },
      before: '<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><cols><col min="1" max="1" width="28" customWidth="1"/><col min="2" max="2" width="80" customWidth="1"/><col min="3" max="3" width="42" customWidth="1"/></cols>',
    },
  ], true)
}

export const TEMPLATES = { 'importar-productos.csv': templateCsv, 'importar-productos.xlsx': templateXlsx }

if (process.argv[1] === import.meta.filename) {
  const folder = join(import.meta.dirname, '../public/plantillas')
  mkdirSync(folder, { recursive: true })
  for (const [file, build] of Object.entries(TEMPLATES)) writeFileSync(join(folder, file), build())
}

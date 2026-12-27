// What the scanner says about a code that is not a piece of this installation.
import type { ScannedCode } from './qr.ts'

/** "Este código no es una etiqueta de Rhino Stock" for any other QR code. */
export const unknownCodeMessage = (productName: string) => `Este código no es una etiqueta de ${productName}`

/** A label of another installation: refused before anything is looked up. */
export const FOREIGN_LABEL_MESSAGE = 'Esta etiqueta es de otro inventario. No se registró nada.'

export function refusedCodeMessage(kind: Exclude<ScannedCode['kind'], 'piece'>, productName: string) {
  return kind === 'foreign' ? FOREIGN_LABEL_MESSAGE : unknownCodeMessage(productName)
}

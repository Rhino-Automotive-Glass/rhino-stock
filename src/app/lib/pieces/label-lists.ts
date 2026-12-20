import type { StockPiece } from '@/types/pieces'
import { parseTypedPiece } from './labels.ts'

export type LabelSearch =
  /** "No. 123": that piece number only. */
  | { number: number }
  /** Part of a product code. */
  | { code: string }
  /**
   * Digits alone, "123" or "000123": piece 123, or a product whose code starts
   * with those digits, zeros included. Product codes can be numeric; Rhino's
   * start with letters, so for them this is the piece number alone.
   */
  | { number: number | null; codePrefix: string }

/** What a search box for labels or movements means by the text typed in it. */
export function parseLabelSearch(text: string): LabelSearch | null {
  const typed = text.trim()
  if (typed === '') return null
  if (/^no\.?\s*\d+$/i.test(typed)) {
    const number = parseTypedPiece(typed)
    if (number !== null) return { number }
  }
  if (/^\d+$/.test(typed)) return { number: parseTypedPiece(typed), codePrefix: typed }
  return { code: typed.toUpperCase() }
}

/**
 * For digits alone: the PostgREST `or` filter on `stock_pieces` that finds the
 * piece or the codes that start with the digits (only digits: nothing to quote).
 */
export function pieceOrCodePrefix({ number, codePrefix }: { number: number | null; codePrefix: string }): string {
  if (!/^\d+$/.test(codePrefix)) throw new Error('codePrefix must be digits')
  const code = `etiquetado.ilike.${codePrefix}*`
  return number === null ? code : `id.eq.${number},${code}`
}

export interface LabelGroup {
  etiquetado: string
  /** `holder` only for a piece in somebody's hand. */
  pieces: { id: number; ubicacion: string | null; holder?: string }[]
}

/** Labels by product: the product with most labels first, numbers in order. */
export function groupLabels(
  pieces: (Pick<StockPiece, 'id' | 'etiquetado' | 'ubicacion'> & { holder?: string | null })[]
): LabelGroup[] {
  const groups = new Map<string, LabelGroup>()
  for (const { id, etiquetado, ubicacion, holder } of pieces) {
    if (!groups.has(etiquetado)) groups.set(etiquetado, { etiquetado, pieces: [] })
    groups.get(etiquetado)!.pieces.push(holder ? { id, ubicacion, holder } : { id, ubicacion })
  }
  return [...groups.values()]
    .map((group) => ({ ...group, pieces: group.pieces.sort((a, b) => a.id - b.id) }))
    .sort((a, b) => b.pieces.length - a.pieces.length || a.etiquetado.localeCompare(b.etiquetado, 'es', { numeric: true }))
}

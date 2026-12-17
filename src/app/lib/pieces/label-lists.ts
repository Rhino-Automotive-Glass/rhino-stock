import type { StockPiece } from '@/types/pieces'

export type LabelSearch = { number: number } | { code: string }

/** "123" and "000123" are label 123; anything else is part of a product code. */
export function parseLabelSearch(text: string): LabelSearch | null {
  const typed = text.trim()
  if (typed === '') return null
  if (/^\d+$/.test(typed)) {
    const number = Number(typed)
    return Number.isSafeInteger(number) && number > 0 ? { number } : null
  }
  return { code: typed.toUpperCase() }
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

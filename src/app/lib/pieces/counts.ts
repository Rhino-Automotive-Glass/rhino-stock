import type { createClient } from '@/app/lib/supabase/server'

export interface PieceCount {
  etiquetado: string
  /** Null while the pieces are in somebody's hand. */
  ubicacion: string | null
  piezas: number
  /** Whose hand they are in, when they are not in a rack. */
  holder: string | null
}

const PAGE = 1000

/** Scanned pieces in racks and in hands, per product and rack or hand. The API returns 1000 rows at a time. */
export async function getPieceCounts(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<{ counts: PieceCount[]; failed: boolean }> {
  const counts: PieceCount[] = []

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('stock_piece_counts')
      .select('etiquetado, ubicacion, piezas, holder')
      .order('etiquetado')
      .order('ubicacion', { nullsFirst: false })
      .order('holder')
      .range(from, from + PAGE - 1)

    if (error) {
      console.error('Error fetching piece counts:', error)
      return { counts: [], failed: true }
    }

    counts.push(...data)
    if (data.length < PAGE) return { counts, failed: false }
  }
}

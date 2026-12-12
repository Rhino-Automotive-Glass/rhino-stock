import type { createClient } from '@/app/lib/supabase/server'

export interface PieceCount {
  etiquetado: string
  ubicacion: string
  piezas: number
}

const PAGE = 1000

/** Scanned pieces in racks, per product and rack. The API returns 1000 rows at a time. */
export async function getPieceCounts(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<{ counts: PieceCount[]; failed: boolean }> {
  const counts: PieceCount[] = []

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('stock_piece_counts')
      .select('etiquetado, ubicacion, piezas')
      .order('etiquetado')
      .order('ubicacion')
      .range(from, from + PAGE - 1)

    if (error) {
      console.error('Error fetching piece counts:', error)
      return { counts: [], failed: true }
    }

    counts.push(...data)
    if (data.length < PAGE) return { counts, failed: false }
  }
}

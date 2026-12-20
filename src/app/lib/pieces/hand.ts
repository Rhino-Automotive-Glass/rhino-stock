import { allPages } from '@/app/lib/supabase/pages'
import type { createClient } from '@/app/lib/supabase/server'

/** A piece in somebody's hand, and where it came from: a rack, or another hand. */
export interface HandPiece {
  id: number
  etiquetado: string
  fromRack: string | null
  fromHand: string | null
  /** When it reached this hand. */
  since: string
}

/** The pieces in the hand of `email`, oldest number first. */
export async function getHand(
  supabase: Awaited<ReturnType<typeof createClient>>,
  email: string
): Promise<{ hand: HandPiece[]; failed: boolean }> {
  const { data, error } = await allPages<{
    id: number; etiquetado: string; rack_antes: string | null; mano_antes: string | null; since: string
  }>((last, _, size) => {
    const query = supabase.from('stock_hand_pieces').select('id, etiquetado, rack_antes, mano_antes, since')
      .eq('holder', email).order('id').limit(size)
    return last ? query.gt('id', last.id) : query
  })
  if (error) {
    console.error('Error fetching the hand:', error)
    return { hand: [], failed: true }
  }
  return {
    hand: data.map(({ rack_antes, mano_antes, ...piece }) => ({ ...piece, fromRack: rack_antes, fromHand: mano_antes })),
    failed: false,
  }
}

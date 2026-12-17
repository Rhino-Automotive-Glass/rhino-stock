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
  const { data: pieces, error } = await supabase
    .from('stock_pieces')
    .select('id, etiquetado, updated_at')
    .eq('status', 'in_hand')
    .eq('holder', email)
    .order('id')
    .limit(500)

  if (error) {
    console.error('Error fetching the hand:', error)
    return { hand: [], failed: true }
  }
  if (pieces.length === 0) return { hand: [], failed: false }

  const { data: events, error: eventsError } = await supabase
    .from('stock_piece_events')
    .select('piece_id, rack_antes, mano_antes')
    .in('piece_id', pieces.map(({ id }) => id))
    .in('action', ['picked_up', 'taken'])
    .order('id', { ascending: false })

  if (eventsError) {
    console.error('Error fetching where the hand came from:', eventsError)
    return { hand: [], failed: true }
  }

  const from = new Map<number, { rack_antes: string | null; mano_antes: string | null }>()
  for (const event of events) if (!from.has(event.piece_id)) from.set(event.piece_id, event)

  return {
    hand: pieces.map(({ id, etiquetado, updated_at }) => ({
      id,
      etiquetado,
      fromRack: from.get(id)?.rack_antes ?? null,
      fromHand: from.get(id)?.mano_antes ?? null,
      since: updated_at,
    })),
    failed: false,
  }
}

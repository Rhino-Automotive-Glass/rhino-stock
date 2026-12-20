import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, databaseError, forbidden, sessionChanged, unauthorized } from '@/app/lib/inventory/responses'
import { MAX_MOVE } from '@/app/lib/pieces/move'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { PickUpResponse } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'

/**
 * Takes pieces into the hand of whoever asks, each on its own: scanned (from a
 * rack or from somebody else's hand), or chosen in the rack window
 * (`scanned: false`, only from a rack).
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canScan) return forbidden()

    const { actor_id, piece_ids, scan_id, rack_id, scanned = true } = await request.json()
    if (actor_id !== userId) return sessionChanged()

    if (!scanned && (!Number.isSafeInteger(rack_id) || rack_id < 1)) return badRequest('Elige un rack de la lista')
    if (!isUuid(scan_id) || typeof scanned !== 'boolean' || !Array.isArray(piece_ids)
      || !piece_ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
      return badRequest()
    }
    if (piece_ids.length < 1 || piece_ids.length > MAX_MOVE) {
      return badRequest(`Levanta de 1 a ${MAX_MOVE} piezas a la vez`)
    }

    const { data, error } = await supabase.rpc('pick_up_stock_pieces', {
      p_piece_ids: piece_ids,
      p_scan_id: scan_id,
      p_scanned: scanned,
      p_rack_id: scanned ? null : rack_id,
    })

    if (error) return databaseError(error, 'Error al levantar las piezas')
    return NextResponse.json(data as PickUpResponse)
  } catch {
    return NextResponse.json({ error: 'Error al levantar las piezas' }, { status: 500 })
  }
}

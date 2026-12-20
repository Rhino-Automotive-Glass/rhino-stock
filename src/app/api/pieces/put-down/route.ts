import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, databaseError, forbidden, sessionChanged, unauthorized } from '@/app/lib/inventory/responses'
import { MAX_MOVE } from '@/app/lib/pieces/move'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { PutDownResponse } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'

/**
 * Puts pieces from the hand of whoever asks into a rack of the list, or, with
 * `rack: null`, each back in the rack it was picked up from.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canScan) return forbidden()

    const { actor_id, piece_ids, rack, scan_id } = await request.json()
    if (actor_id !== userId) return sessionChanged()

    if (rack !== null && (typeof rack !== 'string' || rack.trim().length < 1 || rack.trim().length > 40)) {
      return badRequest('Elige un rack, con un nombre de hasta 40 caracteres')
    }
    if (!isUuid(scan_id) || !Array.isArray(piece_ids) || !piece_ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
      return badRequest()
    }
    if (piece_ids.length < 1 || piece_ids.length > MAX_MOVE) {
      return badRequest(`Deja de 1 a ${MAX_MOVE} piezas a la vez`)
    }

    const { data, error } = await supabase.rpc('put_down_stock_pieces', {
      p_piece_ids: piece_ids,
      p_rack: rack,
      p_scan_id: scan_id,
    })

    if (error) return databaseError(error, 'Error al dejar las piezas', {
      conflict: 'La solicitud no coincide con el movimiento anterior. Revisa las piezas en mano.',
    })
    return NextResponse.json(data as PutDownResponse)
  } catch {
    return NextResponse.json({ error: 'Error al dejar las piezas' }, { status: 500 })
  }
}

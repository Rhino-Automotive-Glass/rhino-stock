import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, databaseError, forbidden, unauthorized } from '@/app/lib/inventory/responses'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { PickUpResponse } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'

const MAX_PIECES = 200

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

    const { piece_ids, scan_id, scanned = true } = await request.json()

    if (!isUuid(scan_id) || typeof scanned !== 'boolean' || !Array.isArray(piece_ids)
      || !piece_ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
      return badRequest()
    }
    if (piece_ids.length < 1 || piece_ids.length > MAX_PIECES) {
      return badRequest(`Levanta de 1 a ${MAX_PIECES} piezas a la vez`)
    }

    const { data, error } = await supabase.rpc('pick_up_stock_pieces', {
      p_piece_ids: piece_ids,
      p_scan_id: scan_id,
      p_scanned: scanned,
    })

    if (error) return databaseError(error, 'Error al levantar las piezas')
    return NextResponse.json(data as PickUpResponse)
  } catch {
    return NextResponse.json({ error: 'Error al levantar las piezas' }, { status: 500 })
  }
}

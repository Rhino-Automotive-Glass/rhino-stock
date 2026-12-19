import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, databaseError, forbidden, sessionChanged, unauthorized } from '@/app/lib/inventory/responses'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { ScanOutResponse } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'

const MAX_PIECES = 200

// Takes a list of pieces out of stock: all of them or, if any has a problem, none.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canScan) return forbidden()

    const { actor_id, piece_ids, reason, scan_id } = await request.json()
    if (actor_id !== userId) return sessionChanged()

    if (reason !== 'sold' && reason !== 'broken') return badRequest('Elige si las piezas se vendieron o se rompieron')
    if (!isUuid(scan_id) || !Array.isArray(piece_ids) || !piece_ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
      return badRequest()
    }
    if (piece_ids.length < 1 || piece_ids.length > MAX_PIECES) {
      return badRequest(`Registra de 1 a ${MAX_PIECES} piezas por salida`)
    }

    const { data, error } = await supabase.rpc('scan_stock_pieces_out', {
      p_piece_ids: piece_ids,
      p_reason: reason,
      p_scan_id: scan_id,
    })

    if (error) return databaseError(error, 'Error al registrar la salida')

    const response = data as ScanOutResponse
    if (response.result === 'conflict') {
      return NextResponse.json(
        { error: 'No se registró la salida: alguna pieza ya no está en el stock', ...response },
        { status: 409 }
      )
    }

    return NextResponse.json(response)
  } catch {
    return NextResponse.json({ error: 'Error al registrar la salida' }, { status: 500 })
  }
}

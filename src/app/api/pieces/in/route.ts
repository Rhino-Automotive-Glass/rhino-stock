import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, databaseError, forbidden, sessionChanged, unauthorized } from '@/app/lib/inventory/responses'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { ScanInResponse, ScanInResult } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'

// Puts a scanned piece in a rack. "Already in stock" is an answer (200), not an
// error: the database decides, and says who scanned it and where.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canScan) return forbidden()

    const { actor_id, piece_id, rack, scan_id, confirm } = await request.json()
    if (actor_id !== userId) return sessionChanged()

    if (typeof rack !== 'string' || normalizeRack(rack) === null) {
      return badRequest('Elige un rack, con un nombre de hasta 40 caracteres')
    }
    if (!Number.isSafeInteger(piece_id) || piece_id < 1 || !isUuid(scan_id)) return badRequest()
    if (confirm !== undefined && confirm !== 'move' && confirm !== 'return') return badRequest()

    const { data, error } = await supabase.rpc('scan_stock_piece_in', {
      p_piece_id: piece_id,
      p_rack: rack,
      p_scan_id: scan_id,
      p_confirm: confirm ?? null,
    })

    if (error) {
      // An error status and not an answer (200) like the others: a page that
      // was open before this answer existed would show it as saved.
      const result: ScanInResult = 'unknown_rack'
      return databaseError(error, 'Error al guardar el escaneo', {
        reference: NextResponse.json(
          { error: `El rack ${normalizeRack(rack)} no está en la lista`, result, piece: null, last: null },
          { status: 409 }
        ),
      })
    }

    return NextResponse.json(data as ScanInResponse)
  } catch {
    return NextResponse.json({ error: 'Error al guardar el escaneo' }, { status: 500 })
  }
}

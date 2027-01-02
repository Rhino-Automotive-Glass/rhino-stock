import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import {
  badRequest,
  databaseError,
  forbidden,
  notFound,
  sessionChanged,
  unauthorized,
} from '@/app/lib/inventory/responses'
import { parseTypedPiece } from '@/app/lib/pieces/labels'
import { isUuid } from '@/app/lib/pieces/uuid'
import { NextRequest, NextResponse } from 'next/server'

const NOT_FOUND = 'Esta etiqueta no existe'

/** POST handler for an action on one label: check the permission, then call its database function. */
export function labelAction(
  action: 'reprint_stock_label' | 'cancel_stock_label',
  messages: { failed: string; conflict: string }
) {
  return async (request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    try {
      const supabase = await createClient()
      const { userId, permissions } = await getCurrentUser(supabase)

      if (!userId) return unauthorized()
      if (!permissions.canPrint) return forbidden()

      const pieceId = parseTypedPiece((await params).id)
      if (pieceId === null) return notFound(NOT_FOUND)

      const { scan_id, actor_id } = await request.json()
      if (actor_id !== undefined && actor_id !== userId) return sessionChanged()
      if (!isUuid(scan_id)) return badRequest()

      const { data, error } = await supabase.rpc(action, { p_piece_id: pieceId, p_scan_id: scan_id })

      if (error) {
        return databaseError(error, messages.failed, {
          notFound: NOT_FOUND,
          conflict: messages.conflict,
        })
      }

      return NextResponse.json({ piece: data })
    } catch {
      return NextResponse.json({ error: messages.failed }, { status: 500 })
    }
  }
}

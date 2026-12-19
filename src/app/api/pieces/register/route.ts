import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, conflict, databaseError, forbidden, sessionChanged, unauthorized } from '@/app/lib/inventory/responses'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { StockPiece } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'node:crypto'

const FAILURE = 'Error al registrar la pieza'

/** Printing already records its event under `request_id`, so placing needs an id
 * of its own, and the same one each time the request is sent again. */
function placingId(requestId: string) {
  const hex = createHash('sha256').update(`place ${requestId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

// A new piece: prints its label and puts it in the rack, in one request.
// `request_id` is made once per save; sent again, both database functions
// answer what they did the first time, so a retry never prints a second label.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canPrint || !permissions.canScan) return forbidden()

    const { actor_id, product_code_id, rack: typed, request_id } = await request.json()
    if (actor_id !== userId) return sessionChanged()
    const rack = typeof typed === 'string' ? normalizeRack(typed) : null

    if (!isUuid(product_code_id)) return badRequest('Elige un producto de la lista')
    if (rack === null) return badRequest('Elige un rack de la lista')
    if (!isUuid(request_id)) return badRequest()

    const { data, error } = await supabase.rpc('register_stock_piece', {
      p_product_code_id: product_code_id,
      p_rack: rack,
      p_request_id: request_id,
      p_placement_id: placingId(request_id),
    })
    if (error) {
      return databaseError(error, FAILURE, {
        notFound: 'El producto no existe o está archivado',
        reference: conflict(`El rack ${rack} no está en la lista`),
        conflict: 'La solicitud ya se usó con otros datos. Revisa las etiquetas antes de continuar.',
      })
    }

    return NextResponse.json({ piece: data as StockPiece }, { status: 201 })
  } catch (error) {
    console.error(FAILURE, error)
    return NextResponse.json({ error: FAILURE }, { status: 500 })
  }
}

import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, conflict, databaseError, forbidden, unauthorized } from '@/app/lib/inventory/responses'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { ScanInResponse, StockPiece } from '@/types/pieces'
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

    const { product_code_id, rack: typed, request_id } = await request.json()
    const rack = typeof typed === 'string' ? normalizeRack(typed) : null

    if (!isUuid(product_code_id)) return badRequest('Elige un producto de la lista')
    if (rack === null) return badRequest('Elige un rack de la lista')
    if (!isUuid(request_id)) return badRequest()

    // Before printing: a label for a rack that is gone would be a piece nowhere.
    const { data: listed, error: rackError } = await supabase
      .from('stock_racks').select('id').eq('name', rack).maybeSingle()
    if (rackError) return databaseError(rackError, FAILURE)
    if (!listed) return conflict(`El rack ${rack} no está en la lista`)

    const { data: printed, error: printError } = await supabase.rpc('print_stock_labels', {
      p_product_code_id: product_code_id,
      p_quantity: 1,
      p_batch_id: request_id,
    })
    if (printError) {
      return databaseError(printError, FAILURE, { notFound: 'El producto no existe o está archivado' })
    }
    const [piece] = printed as StockPiece[]

    const { data: placed, error: scanError } = await supabase.rpc('scan_stock_piece_in', {
      p_piece_id: piece.id,
      p_rack: rack,
      p_scan_id: placingId(request_id),
      p_confirm: null,
    })
    const answer = placed as ScanInResponse | null
    if (scanError || answer?.result !== 'added') {
      if (scanError) console.error(FAILURE, scanError)
      // Printed, but not in the rack: it waits in Etiquetas QR, to be scanned.
      return conflict(`La etiqueta ${piece.id} se creó, pero no quedó en el rack ${rack}. Escanéala para agregarla.`)
    }

    return NextResponse.json({ piece: answer.piece }, { status: 201 })
  } catch (error) {
    console.error(FAILURE, error)
    return NextResponse.json({ error: FAILURE }, { status: 500 })
  }
}

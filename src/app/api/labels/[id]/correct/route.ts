import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import {
  badRequest,
  conflict,
  databaseError,
  forbidden,
  notFound,
  unauthorized,
} from '@/app/lib/inventory/responses'
import { parseTypedPiece } from '@/app/lib/pieces/labels'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { StockPiece } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'

const NO_LABEL = 'Esta etiqueta no existe'
const NO_PRODUCT = 'El producto no existe o está archivado'
const FAILED = 'Error al corregir el producto'

interface Corrected {
  result: 'corrected' | 'unchanged' | 'not_correctable' | 'unknown'
  piece: StockPiece | null
}

/**
 * Changes the product of a label printed for the wrong one: free, or in a rack.
 * The same scan_id sent again is the same correction.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canPrint) return forbidden()

    const pieceId = parseTypedPiece((await params).id)
    if (pieceId === null) return notFound(NO_LABEL)

    const { product_code_id, scan_id } = await request.json()
    if (!isUuid(product_code_id)) return badRequest('Elige un producto de la lista')
    if (!isUuid(scan_id)) return badRequest()

    const { data, error } = await supabase.rpc('correct_stock_piece_product', {
      p_piece_id: pieceId,
      p_product_code_id: product_code_id,
      p_scan_id: scan_id,
    })
    if (error) return databaseError(error, FAILED, { notFound: NO_PRODUCT })

    const { result, piece } = data as Corrected
    if (result === 'unknown') return notFound(NO_LABEL)
    if (result === 'not_correctable') {
      return conflict('Esta etiqueta ya salió del stock o está cancelada, no se puede corregir')
    }
    return NextResponse.json({ result, piece })
  } catch {
    return NextResponse.json({ error: FAILED }, { status: 500 })
  }
}

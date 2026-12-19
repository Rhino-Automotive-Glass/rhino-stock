import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, databaseError, forbidden, sessionChanged, unauthorized } from '@/app/lib/inventory/responses'
import { isUuid } from '@/app/lib/pieces/uuid'
import type { StockPiece } from '@/types/pieces'
import { NextRequest, NextResponse } from 'next/server'

// Prints `quantity` labels for a product. `batch_id` is made by the form, so the
// same print sent twice gets the same labels back instead of new ones.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canPrint) return forbidden()

    const { actor_id, product_code_id, quantity, batch_id } = await request.json()
    if (actor_id !== userId) return sessionChanged()

    if (!isUuid(product_code_id)) return badRequest('Elige un producto de la lista')
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      return badRequest('Escribe una cantidad de 1 a 100 etiquetas')
    }
    if (!isUuid(batch_id)) return badRequest()

    const { data, error } = await supabase.rpc('print_stock_labels', {
      p_product_code_id: product_code_id,
      p_quantity: quantity,
      p_batch_id: batch_id,
    })

    if (error) {
      return databaseError(error, 'Error al crear las etiquetas', {
        notFound: 'El producto no existe o está archivado',
      })
    }

    return NextResponse.json({ pieces: data as StockPiece[] }, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Error al crear las etiquetas' }, { status: 500 })
  }
}

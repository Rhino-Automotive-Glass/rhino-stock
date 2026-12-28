import { isUuid } from '@/app/lib/pieces/uuid'
import { answerProductChange, isText, readTyped } from '@/app/lib/products/server'

/**
 * A new product. `request_id` is made once per action, so the same request
 * sent twice creates one product and gets the same answer.
 */
export async function POST(request: Request) {
  return answerProductChange(request, (supabase, body) => {
    const { request_id, sku, active } = body
    const typed = readTyped(body)
    if (!isUuid(request_id) || !isText(sku) || !typed || typeof active !== 'boolean') return null
    return supabase.rpc('create_stock_product', {
      p_request_id: request_id,
      p_sku: sku,
      p_name: typed.name,
      p_barcode: typed.barcode,
      p_active: active,
    })
  }, 201)
}

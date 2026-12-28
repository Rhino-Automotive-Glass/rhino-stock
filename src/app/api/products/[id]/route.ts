import { isUuid } from '@/app/lib/pieces/uuid'
import { answerProductChange, isText, readTyped } from '@/app/lib/products/server'

/**
 * The name and barcode of a product, both replaced. `version` is the product
 * as the person saw it: if it changed since then, the answer is 409 with
 * `current` and nothing is written. `active` goes along as it was seen, because
 * the database replaces the three values. Codes never change: a body with one
 * is refused, not half obeyed.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return answerProductChange(request, (supabase, body) => {
    const { request_id, version, active } = body
    const typed = readTyped(body)
    if ('sku' in body) return null
    if (!isUuid(id) || !isUuid(request_id) || !isText(version) || !typed || typeof active !== 'boolean') return null
    return supabase.rpc('update_stock_product', {
      p_request_id: request_id,
      p_product_id: id,
      p_version: version,
      p_name: typed.name,
      p_barcode: typed.barcode,
      p_active: active,
    })
  })
}

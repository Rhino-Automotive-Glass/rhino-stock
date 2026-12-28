import { isUuid } from '@/app/lib/pieces/uuid'
import { answerProductChange, isText } from '@/app/lib/products/server'

/**
 * Deactivates a product (it can no longer be picked for new labels) or
 * activates it again. Its labels, pieces and history stay as they are.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return answerProductChange(request, (supabase, { request_id, version, active }) => {
    if (!isUuid(id) || !isUuid(request_id) || !isText(version) || typeof active !== 'boolean') return null
    return supabase.rpc('set_stock_product_active', {
      p_request_id: request_id,
      p_product_id: id,
      p_version: version,
      p_active: active,
    })
  })
}

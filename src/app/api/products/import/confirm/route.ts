import { isUuid } from '@/app/lib/pieces/uuid'
import { answerProductChange, isText } from '@/app/lib/products/server'

export const maxDuration = 30

/**
 * Applies a preview, whole or not at all. It names the preview and nothing of
 * what is in it: the database has the rows, and refuses them if they, the
 * person or the products are not the ones that were checked. The same
 * `request_id` again gets the first answer, so a lost one can be recovered.
 */
export async function POST(request: Request) {
  return answerProductChange(request, (supabase, { request_id, preview_id, digest }) => {
    if (!isUuid(request_id) || !isUuid(preview_id) || !isText(digest)) return null
    return supabase
      .rpc('confirm_stock_product_batch', { p_request_id: request_id, p_preview_id: preview_id, p_digest: digest })
      .then(({ data, error }) => ({ data: data && { ...data, reference: request_id }, error }))
  })
}

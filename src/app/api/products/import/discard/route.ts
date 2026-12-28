import { isUuid } from '@/app/lib/pieces/uuid'
import { answerProductChange } from '@/app/lib/products/server'
import type { ImportDiscarded } from '@/types/products'

/** As the database answers: `answer` is what the import's own request got. */
type Discarded = { result: 'discarded' } | { result: 'confirmed'; request_id: string; answer: object }

/**
 * Withdraws a preview: from then on nobody can confirm it. If it was already
 * imported, nothing is undone and the answer is its receipt. The same request
 * again gets the same answer, so a lost one can be asked for again.
 */
export async function POST(request: Request) {
  return answerProductChange(
    request,
    (supabase, { preview_id }) => {
      if (!isUuid(preview_id)) return null
      return supabase
        .rpc('discard_stock_product_preview', { p_preview_id: preview_id })
        .then(({ data, error }) => ({
          data: data && toAnswer(data as Discarded),
          // A database without migration 20261228000001 still administers
          // products: only this cannot be done, and the preview expires alone.
          error: error?.code === 'PGRST202' ? { ...error, code: undefined } : error,
        }))
    },
    200,
    {
      failed: 'No se pudo cancelar',
      unavailable: 'No se pudo cancelar',
      preview_unavailable: 'Esa revisión ya había vencido o ya no existía. No se importó nada con ella.',
    }
  )
}

const toAnswer = (data: Discarded): ImportDiscarded =>
  data.result === 'confirmed'
    ? ({ result: 'confirmed', receipt: { ...data.answer, reference: data.request_id } } as ImportDiscarded)
    : { result: 'discarded' }

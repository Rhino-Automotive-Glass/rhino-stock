import type { createClient } from '@/app/lib/supabase/server'
import type { ProductLimits } from '@/types/products'

/**
 * What the database says this session may do with products: `ready` only in a
 * standalone installation, for a person with stock.manage.products. Everything
 * else is a refusal, and anything not understood is one too.
 */
export type ProductAccess =
  | { status: 'ready'; limits: ProductLimits }
  | {
      status:
        /** Not this person. */
        | 'permission'
        /** Products come from elsewhere (Rhino Code), or the migration is not there. */
        | 'unsupported'
        /** The installation's record and its objects disagree: its owner must look. */
        | 'inconsistent'
        /** Nobody could tell. */
        | 'unavailable'
    }

const LIMITS = [
  'max_rows', 'max_bytes', 'preview_minutes', 'previews', 'page_size',
  'query_length', 'sku_length', 'name_length', 'barcode_length',
] as const satisfies readonly (keyof ProductLimits)[]

/** The answer of `stock_product_admin_capabilities()`, contract 1. */
export function readProductAccess(result: { data: unknown; error: { code?: string } | null }): ProductAccess {
  if (result.error) {
    // PGRST202: there is no such function; this database has no product administration.
    if (result.error.code === 'PGRST202') return { status: 'unsupported' }
    return { status: result.error.code === '42501' ? 'permission' : 'unavailable' }
  }
  const answer = result.data as {
    contract?: unknown; supported?: unknown; can_manage?: unknown; reason?: unknown; limits?: Record<string, unknown>
  } | null
  if (typeof answer !== 'object' || answer === null || answer.contract !== 1) return { status: 'unavailable' }

  if (answer.supported === true && answer.can_manage === true) {
    const limits = answer.limits
    return LIMITS.every((name) => Number.isSafeInteger(limits?.[name]) && (limits![name] as number) > 0)
      ? { status: 'ready', limits: limits as unknown as ProductLimits }
      : { status: 'unavailable' }
  }
  const { reason } = answer
  return { status: reason === 'permission' || reason === 'unsupported' || reason === 'inconsistent' ? reason : 'unavailable' }
}

export async function getProductAccess(supabase: Awaited<ReturnType<typeof createClient>>): Promise<ProductAccess> {
  const result = await supabase.rpc('stock_product_admin_capabilities')
  const access = readProductAccess(result)
  if (access.status === 'unavailable' || access.status === 'inconsistent') {
    console.error('Product administration is not available:', access.status, result.error?.code)
  }
  return access
}

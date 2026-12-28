import type { createClient } from '@/app/lib/supabase/server'
import type { Product } from '@/types/products'
import { STATUSES, type ProductFilters } from './filters.ts'

/** Products on one page of the catalog. */
export const PAGE_ROWS = 50

export type ProductList =
  | { ok: true; products: Product[]; total: number; nextAfter: string | null }
  | { ok: false; reason: 'too_long' | 'failed' }

/** One page of the catalog, by code. The database counts, orders and pages it. */
export async function loadProducts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  { q, estado, despues }: ProductFilters
): Promise<ProductList> {
  const { data, error } = await supabase.rpc('list_stock_products', {
    p_query: q || null,
    p_status: STATUSES.find(({ value }) => value === estado)!.status,
    p_after: despues,
    p_limit: PAGE_ROWS,
  })
  if (error) {
    // The only thing a person can get wrong here is a very long search.
    if (error.code === '22023') return { ok: false, reason: 'too_long' }
    console.error('Error fetching products:', error.code, error.message)
    return { ok: false, reason: 'failed' }
  }
  const { items, total, next_after } = data as { items: Product[]; total: number; next_after: string | null }
  return { ok: true, products: items, total, nextAfter: next_after }
}

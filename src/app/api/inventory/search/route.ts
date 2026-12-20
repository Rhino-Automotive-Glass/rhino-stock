import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { NOT_CONFIGURED, parseProductSearch, toProductResults } from '@/app/lib/inventory/product-search'
import { badRequest, databaseError, forbidden, unauthorized } from '@/app/lib/inventory/responses'
import { NextResponse } from 'next/server'

/**
 * Products to pick for a manual count, a label or a correction: active
 * products whose code starts with the text (or, in a standalone installation,
 * whose barcode is the text). Answered by this installation's database through
 * `search_stock_products`, which checks the permission again; no other
 * application is called and no token leaves this server.
 */
export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canCreate && !permissions.canAdjust && !permissions.canPrint) return forbidden()

    const search = parseProductSearch(new URL(request.url).searchParams)
    if ('error' in search) return badRequest(search.error)

    const { data, error } = await supabase.rpc('search_stock_products', { p_query: search.query, p_limit: search.limit })
    if (error?.code === '55000') {
      console.error('Product search is not configured', error)
      return NextResponse.json({ error: NOT_CONFIGURED }, { status: 503 })
    }
    if (error) return databaseError(error, 'Error al buscar productos')

    const results = toProductResults(data)
    return NextResponse.json({ results, count: results.length, query: search.query })
  } catch {
    return NextResponse.json({ error: 'Error al buscar productos' }, { status: 500 })
  }
}

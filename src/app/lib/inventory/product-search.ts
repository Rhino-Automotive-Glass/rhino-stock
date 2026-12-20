/**
 * The product search of this installation (GET /api/inventory/search): the
 * database's `search_stock_products`, over whichever product source the
 * installation was set up with (supabase/module/products/). It never calls
 * another application.
 */

export const SEARCH = { minChars: 1, maxChars: 64, defaultLimit: 20, maxLimit: 50 } as const

export interface ProductResult {
  id: string
  code: string
  description: string
  verified: boolean
}

/** The text and limit asked for, or the message to answer with (400). */
export function parseProductSearch(params: URLSearchParams): { query: string; limit: number } | { error: string } {
  const query = (params.get('q') ?? '').trim()
  if (query.length < SEARCH.minChars) return { error: 'Escribe parte del código del producto' }
  if (query.length > SEARCH.maxChars) return { error: `Escribe hasta ${SEARCH.maxChars} caracteres` }

  const typed = params.get('limit')
  if (typed === null || typed === '') return { query, limit: SEARCH.defaultLimit }
  if (!/^\d{1,4}$/.test(typed)) return { error: 'Límite no válido' }
  return { query, limit: Math.min(Math.max(Number(typed), 1), SEARCH.maxLimit) }
}

/** Codes stay text: "000123" keeps its zeros. */
export function toProductResults(rows: unknown): ProductResult[] {
  if (!Array.isArray(rows)) return []
  return rows.map((row) => ({
    id: String(row.id),
    code: String(row.code),
    description: typeof row.description === 'string' ? row.description : '',
    verified: row.verified === true,
  }))
}

/** Shown when the installation has no product source set up (database code 55000). */
export const NOT_CONFIGURED =
  'La búsqueda de productos no está configurada en esta instalación. Pide a quien administra el sistema que la configure.'

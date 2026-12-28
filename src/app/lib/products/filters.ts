/** The address of the catalog: /productos?q=…&estado=…&despues=…. */

export const STATUSES = [
  { value: 'todos', label: 'Todos', status: 'all' },
  { value: 'activos', label: 'Activos', status: 'active' },
  { value: 'inactivos', label: 'Inactivos', status: 'inactive' },
] as const

export type StatusFilter = (typeof STATUSES)[number]['value']

export interface ProductFilters {
  /** Part of a code, name or barcode. */
  q: string
  estado: StatusFilter
  /** The last code of the page before: the list goes on after it. */
  despues: string | null
}

type SearchParams = Record<string, string | string[] | undefined>

// PostgreSQL has no text with a zero byte, and an address can ask for one.
const first = (value: string | string[] | undefined) =>
  ((Array.isArray(value) ? value[0] : value) ?? '').replaceAll('\0', '').trim()

export function parseProductFilters(params: SearchParams): ProductFilters {
  const estado = first(params.estado)
  return {
    q: first(params.q),
    estado: STATUSES.find(({ value }) => value === estado)?.value ?? 'todos',
    despues: first(params.despues) || null,
  }
}

/** The address with these filters. Without `despues`, always the first page. */
export function productsHref({ q, estado, despues }: Partial<ProductFilters>): string {
  const params = new URLSearchParams()
  if (q) params.set('q', q)
  if (estado && estado !== 'todos') params.set('estado', estado)
  if (despues) params.set('despues', despues)
  return params.size > 0 ? `/productos?${params}` : '/productos'
}

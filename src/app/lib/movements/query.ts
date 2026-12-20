import type { createClient } from '@/app/lib/supabase/server'
import { allPages } from '@/app/lib/supabase/pages'
import { pieceOrCodePrefix } from '@/app/lib/pieces/label-lists'
import {
  ACTION_GROUPS,
  periodBounds,
  quoteFilter,
  searchQuery,
  type Filters,
  type MovementRow,
} from './movements.ts'

type Client = Awaited<ReturnType<typeof createClient>>

const COLUMNS =
  'id, piece_id, action, ubicacion, area, area_antes, actor, created_at, etiquetado_antes, etiquetado, rack_antes, mano_antes, sin_escaneo, stock_pieces!inner(etiquetado)'

function filtered(supabase: Client, filters: Filters, now: Date, before: number | null) {
  const { from, to } = periodBounds(filters, now)
  let query = supabase.from('stock_piece_events').select(COLUMNS).gte('created_at', from)
  if (to) query = query.lt('created_at', to)
  if (before) query = query.lt('id', before)
  if (filters.accion) query = query.in('action', [...ACTION_GROUPS[filters.accion].actions])
  if (filters.rack) {
    const rack = quoteFilter(filters.rack)
    query = query.or(`ubicacion.eq.${rack},rack_antes.eq.${rack}`)
  }
  if (filters.area) {
    const area = quoteFilter(filters.area)
    query = query.or(`area.eq.${area},area_antes.eq.${area}`)
  }
  if (filters.persona) {
    const person = quoteFilter(filters.persona)
    query = query.or(`actor.eq.${person},mano_antes.eq.${person}`)
  }
  if (filters.q) {
    const search = searchQuery(filters.q)
    if ('code' in search) query = query.ilike('stock_pieces.etiquetado', `%${search.code}%`)
    else if (!('codePrefix' in search)) query = query.eq('piece_id', search.number)
    // The piece, or a product code that starts with the digits: one filter on the joined piece.
    else query = query.or(pieceOrCodePrefix(search), { referencedTable: 'stock_pieces' })
  }
  return query.order('id', { ascending: false })
}

type Loaded = Omit<MovementRow, 'product'> & { stock_pieces: { etiquetado: string } | { etiquetado: string }[] }

const toRow = ({ stock_pieces, ...event }: Loaded): MovementRow => ({
  ...event,
  product: (Array.isArray(stock_pieces) ? stock_pieces[0] : stock_pieces)?.etiquetado ?? '',
})

/** One page of the list: `limit` rows, and whether there are older ones. */
export async function loadMovements(
  supabase: Client,
  filters: Filters,
  now: Date,
  limit: number
): Promise<{ rows: MovementRow[]; hasMore: boolean; failed: boolean }> {
  const query = filtered(supabase, filters, now, filters.antes)
  const { data, error } = await query.limit(limit + 1)
  if (error) {
    console.error('Error fetching movements:', error)
    return { rows: [], hasMore: false, failed: true }
  }
  const rows = (data as unknown as Loaded[]).map(toRow)
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit, failed: false }
}

const PAGE = 1000

/** Every row that matches, newest first, up to `most`; the API answers 1000 at a time. */
export async function loadAllMovements(
  supabase: Client,
  filters: Filters,
  now: Date,
  most: number
): Promise<MovementRow[] | null> {
  const rows: MovementRow[] = []
  let before: number | null = null
  while (rows.length < most) {
    const query = filtered(supabase, filters, now, before)
    const { data, error } = await query.limit(Math.min(PAGE, most - rows.length))
    if (error) {
      console.error('Error fetching movements for the CSV:', error)
      return null
    }
    rows.push(...(data as unknown as Loaded[]).map(toRow))
    if (data.length < PAGE) return rows
    before = rows[rows.length - 1].id
  }
  return rows
}

export interface Hand {
  email: string
  pieces: number
  /** When the oldest of its pieces reached it. */
  since: string
}

/** Who holds pieces now: how many, and since when, the longest held first. */
export async function loadHands(supabase: Client): Promise<{ hands: Hand[]; failed: boolean }> {
  const { data, error } = await allPages<Hand>((_, offset, size) =>
    supabase.from('stock_hands').select('email, pieces, since')
      .order('since').order('email').range(offset, offset + size - 1))
  if (error) console.error('Error fetching the hands:', error)
  return { hands: data ?? [], failed: !!error }
}

/** Include past places and people even when they are absent from the current map or page. */
export async function loadChoices(supabase: Client) {
  const [places, people] = await Promise.all([
    allPages<{ area: string | null; rack: string | null }>((_, offset, size) =>
      supabase.from('stock_movement_places').select('area, rack')
        .order('area').order('rack').range(offset, offset + size - 1)),
    allPages<{ email: string }>((_, offset, size) =>
      supabase.from('stock_movement_people').select('email').order('email').range(offset, offset + size - 1)),
  ])
  const groups = new Map<string | null, string[]>()
  for (const { area, rack } of places.data ?? []) {
    if (!groups.has(area)) groups.set(area, [])
    if (rack) groups.get(area)!.push(rack)
  }
  return {
    areas: [...groups].map(([name, racks]) => ({ name, racks })),
    people: (people.data ?? []).map(({ email }) => email),
    failed: !!(places.error || people.error),
  }
}

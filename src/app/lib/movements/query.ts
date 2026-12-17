import type { createClient } from '@/app/lib/supabase/server'
import type { Area } from '@/app/lib/racks/areas'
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
  'id, piece_id, action, ubicacion, actor, created_at, etiquetado_antes, etiquetado, rack_antes, mano_antes, sin_escaneo, stock_pieces!inner(etiquetado)'

/** The area of each rack, by its name. */
export const areaByRack = (areas: Area[]) =>
  new Map(areas.flatMap(({ name, racks }) => racks.map((rack) => [rack.name, name] as const)))

/**
 * The events that match the filters, newest first, older than `before` when given.
 * Null when the area has no racks, so nothing can match.
 */
function filtered(supabase: Client, filters: Filters, areas: Area[], now: Date, before: number | null) {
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
    const racks = areas.find(({ name }) => name === filters.area)?.racks ?? []
    if (racks.length === 0) return null
    const list = racks.map(({ name }) => quoteFilter(name)).join(',')
    query = query.or(`ubicacion.in.(${list}),rack_antes.in.(${list})`)
  }
  if (filters.persona) {
    const person = quoteFilter(filters.persona)
    query = query.or(`actor.eq.${person},mano_antes.eq.${person}`)
  }
  if (filters.q) {
    const search = searchQuery(filters.q)
    query = 'number' in search ? query.eq('piece_id', search.number) : query.ilike('stock_pieces.etiquetado', `%${search.code}%`)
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
  areas: Area[],
  now: Date,
  limit: number
): Promise<{ rows: MovementRow[]; hasMore: boolean; failed: boolean }> {
  const query = filtered(supabase, filters, areas, now, filters.antes)
  if (!query) return { rows: [], hasMore: false, failed: false }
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
  areas: Area[],
  now: Date,
  most: number
): Promise<MovementRow[] | null> {
  const rows: MovementRow[] = []
  let before: number | null = null
  while (rows.length < most) {
    const query = filtered(supabase, filters, areas, now, before)
    if (!query) return rows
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
  const { data: pieces, error } = await supabase
    .from('stock_pieces')
    .select('id, holder, updated_at')
    .eq('status', 'in_hand')
    .limit(PAGE)
  if (error) {
    console.error('Error fetching the hands:', error)
    return { hands: [], failed: true }
  }
  if (pieces.length === 0) return { hands: [], failed: false }

  const { data: events, error: eventsError } = await supabase
    .from('stock_piece_events')
    .select('piece_id, created_at')
    .in('piece_id', pieces.map(({ id }) => id))
    .in('action', ['picked_up', 'taken'])
    .order('id', { ascending: false })
  if (eventsError) {
    console.error('Error fetching since when hands hold their pieces:', eventsError)
    return { hands: [], failed: true }
  }

  const reached = new Map<number, string>()
  for (const { piece_id, created_at } of events) if (!reached.has(piece_id)) reached.set(piece_id, created_at)

  const hands = new Map<string, Hand>()
  for (const { id, holder, updated_at } of pieces) {
    if (!holder) continue
    const since = reached.get(id) ?? updated_at
    const hand = hands.get(holder) ?? { email: holder, pieces: 0, since }
    hand.pieces += 1
    if (since < hand.since) hand.since = since
    hands.set(holder, hand)
  }
  return { hands: [...hands.values()].sort((a, b) => a.since.localeCompare(b.since)), failed: false }
}

/** The people in the latest events, for the Persona filter. */
export async function loadPeople(supabase: Client): Promise<string[]> {
  const { data, error } = await supabase
    .from('stock_piece_events')
    .select('actor, mano_antes')
    .order('id', { ascending: false })
    .limit(PAGE)
  if (error) {
    console.error('Error fetching the people in the movements:', error)
    return []
  }
  const people = new Set(data.flatMap(({ actor, mano_antes }) => [actor, mano_antes]).filter((email) => email !== null))
  return [...people].sort((a, b) => a.localeCompare(b))
}

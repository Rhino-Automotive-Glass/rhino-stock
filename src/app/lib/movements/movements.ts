import { formatPieceNumber } from '../pieces/labels.ts'
import { parseLabelSearch, type LabelSearch } from '../pieces/label-lists.ts'

/** Movimientos: what happened to labelled pieces, from their history. Times are Mexico City's. */

const timeZone = 'America/Mexico_City'
// Mexico City has had no daylight saving time since 2022: midnight is 06:00 UTC all year.
const OFFSET = '-06:00'

export const ACTION_GROUPS = {
  entradas: { label: 'Entradas', actions: ['scanned_in', 'returned'] },
  movimientos: { label: 'Movimientos', actions: ['picked_up', 'taken', 'put_down', 'moved'] },
  salidas: { label: 'Salidas', actions: ['sold', 'broken'] },
  etiquetas: { label: 'Etiquetas', actions: ['printed', 'reprinted', 'cancelled', 'corrected'] },
} as const

export type ActionGroup = keyof typeof ACTION_GROUPS
export type Period = 'hoy' | '7' | '30' | 'fechas'

export const PERIODS: { value: Period; label: string }[] = [
  { value: 'hoy', label: 'Hoy' },
  { value: '7', label: '7 días' },
  { value: '30', label: '30 días' },
  { value: 'fechas', label: 'Fechas' },
]

export interface Filters {
  periodo: Period
  /** YYYY-MM-DD, only with periodo "fechas". */
  desde: string | null
  hasta: string | null
  accion: ActionGroup | null
  area: string | null
  rack: string | null
  /** Who did it, or whose hand it left. */
  persona: string | null
  /** A piece number or part of a product code. */
  q: string | null
  /** Older than this event: the next page. */
  antes: number | null
}

/** One event of a piece's history, with the piece's product. */
export interface MovementRow {
  id: number
  piece_id: number
  action: string
  ubicacion: string | null
  actor: string
  created_at: string
  etiquetado_antes: string | null
  etiquetado: string | null
  area: string | null
  area_antes: string | null
  rack_antes: string | null
  mano_antes: string | null
  sin_escaneo: boolean
  product: string
}

export type Place = { kind: 'rack'; name: string; area: string | null } | { kind: 'hand'; email: string } | { kind: 'new' } | { kind: 'out' }

type SearchParams = Record<string, string | string[] | undefined>

const first = (value: string | string[] | undefined) => {
  const text = (Array.isArray(value) ? value[0] : value)?.trim()
  return text ? text : null
}

const isDate = (text: string | null): text is string => {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
}

export function parseFilters(params: SearchParams): Filters {
  let periodo = (PERIODS.map(({ value }) => value) as string[]).includes(first(params.periodo) ?? '')
    ? (first(params.periodo) as Period)
    : '7'
  let desde: string | null = null
  let hasta: string | null = null
  if (periodo === 'fechas') {
    const start = first(params.desde)
    const end = first(params.hasta)
    if (isDate(start)) {
      desde = start
      hasta = isDate(end) ? end : null
      if (hasta && hasta < desde) [desde, hasta] = [hasta, desde]
    } else {
      periodo = '7'
    }
  }
  const accion = first(params.accion)
  const antes = Number(first(params.antes))

  return {
    periodo,
    desde,
    hasta,
    accion: accion && accion in ACTION_GROUPS ? (accion as ActionGroup) : null,
    area: first(params.area),
    rack: first(params.rack),
    persona: first(params.persona),
    q: first(params.q),
    antes: Number.isSafeInteger(antes) && antes > 0 ? antes : null,
  }
}

const day = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone })
/** The date in Mexico City, YYYY-MM-DD. */
const localDate = (when: Date) => day.format(when)
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const midnight = (date: string) => new Date(`${date}T00:00:00${OFFSET}`).toISOString()

/** The period as instants: from its first midnight, to the midnight after it (null: until now). */
export function periodBounds({ periodo, desde, hasta }: Filters, now: Date): { from: string; to: string | null } {
  const today = localDate(now)
  switch (periodo) {
    case 'hoy': return { from: midnight(today), to: null }
    case '30': return { from: midnight(addDays(today, -29)), to: null }
    case 'fechas':
      if (desde) return { from: midnight(desde), to: hasta ? midnight(addDays(hasta, 1)) : null }
      return { from: midnight(addDays(today, -6)), to: null }
    default: return { from: midnight(addDays(today, -6)), to: null }
  }
}

/** Where an action took a piece from and to; null where it says nothing about a place. */
export function fromTo(row: MovementRow): { from: Place | null; to: Place | null } {
  const rack = (name: string | null, area: string | null): Place | null => (name ? { kind: 'rack', name, area } : null)
  const hand = (email: string | null): Place | null => (email ? { kind: 'hand', email } : null)
  switch (row.action) {
    case 'scanned_in': return { from: { kind: 'new' }, to: rack(row.ubicacion, row.area) }
    case 'returned': return { from: { kind: 'out' }, to: rack(row.ubicacion, row.area) }
    case 'moved': return { from: rack(row.rack_antes, row.area_antes), to: rack(row.ubicacion, row.area) }
    case 'picked_up': return { from: rack(row.rack_antes, row.area_antes), to: hand(row.actor) }
    case 'taken': return { from: hand(row.mano_antes), to: hand(row.actor) }
    case 'put_down': return { from: hand(row.mano_antes), to: rack(row.ubicacion, row.area) }
    case 'sold':
    case 'broken':
      return { from: rack(row.ubicacion, row.area) ?? hand(row.mano_antes), to: { kind: 'out' } }
    default: return { from: null, to: null }
  }
}

export type Tone = 'in' | 'up' | 'down' | 'out' | 'label'

const LABELS: Record<string, { text: string; tone: Tone }> = {
  scanned_in: { text: 'Entrada', tone: 'in' },
  returned: { text: 'Regresada', tone: 'in' },
  picked_up: { text: 'Levantada', tone: 'up' },
  taken: { text: 'Tomada', tone: 'up' },
  put_down: { text: 'Dejada', tone: 'down' },
  moved: { text: 'Movida', tone: 'down' },
  sold: { text: 'Salida: vendida', tone: 'out' },
  broken: { text: 'Salida: rota', tone: 'out' },
  printed: { text: 'Impresa', tone: 'label' },
  reprinted: { text: 'Reimpresa', tone: 'label' },
  cancelled: { text: 'Cancelada', tone: 'label' },
  corrected: { text: 'Corregida', tone: 'label' },
}

export const actionLabel = (action: string) => LABELS[action] ?? { text: action, tone: 'label' as Tone }

/**
 * A value for a PostgREST `or=(…)` or `in.(…)` list, in double quotes, so a comma,
 * a parenthesis or a dot in it cannot add a condition.
 */
export const quoteFilter = (value: string) => `"${value.replace(/[\\"]/g, (character) => `\\${character}`)}"`

/** A typed search: a piece number, or part of a product code (as an ilike pattern, its wildcards escaped). */
export function searchQuery(text: string): LabelSearch {
  const search = parseLabelSearch(text) ?? { code: '' }
  return 'code' in search ? { code: search.code.replace(/[\\%_]/g, (character) => `\\${character}`) } : search
}

/** A place as the page and the CSV say it. */
export function placeText(place: Place | null): string {
  if (!place) return ''
  switch (place.kind) {
    case 'rack': return `${place.name} (${place.area ?? 'área desconocida'})`
    case 'hand': return `mano de ${place.email}`
    case 'new': return 'nueva'
    case 'out': return 'fuera'
  }
}

/** The product, or for a correction the product before and after. */
export const productText = (row: MovementRow) =>
  row.action === 'corrected' && row.etiquetado_antes ? `${row.etiquetado_antes} → ${row.etiquetado ?? row.product}` : row.product

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
export const timeLabel = (iso: string) => time.format(new Date(iso))

const longDay = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone })

/** "Hoy, jueves 17 de diciembre"; the year only when it is not this one. */
export function dayLabel(iso: string, now: Date): string {
  const parts = Object.fromEntries(longDay.formatToParts(new Date(iso)).map(({ type, value }) => [type, value]))
  const date = localDate(new Date(iso))
  const today = localDate(now)
  const text = `${parts.weekday} ${parts.day} de ${parts.month}${date.slice(0, 4) === today.slice(0, 4) ? '' : ` de ${parts.year}`}`
  if (date === today) return `Hoy, ${text}`
  if (date === addDays(today, -1)) return `Ayer, ${text}`
  return text
}

/** The Mexico City date of an event, to group rows by day. */
export const dayKey = (iso: string) => localDate(new Date(iso))

const cell = (value: string) => {
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** The rows as a CSV that Excel opens as UTF-8. */
export function toCsv(rows: MovementRow[]): string {
  const lines = [['Fecha', 'Hora', 'Acción', 'Pieza', 'Producto', 'De', 'A', 'Persona', 'Sin escanear']]
  for (const row of rows) {
    const { from, to } = fromTo(row)
    lines.push([
      dayKey(row.created_at),
      timeLabel(row.created_at),
      actionLabel(row.action).text,
      formatPieceNumber(row.piece_id),
      productText(row),
      placeText(from),
      placeText(to),
      row.actor,
      row.sin_escaneo ? 'sí' : '',
    ])
  }
  return `﻿${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`
}

const DAY = 86_400_000

/** Since when a hand holds its pieces: late after a day, when they should have been put down. */
export function sinceLabel(iso: string, now: Date): { text: string; isLate: boolean } {
  const date = localDate(new Date(iso))
  const today = localDate(now)
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY)
  const text =
    days === 0 ? `desde hoy ${timeLabel(iso)}` : days === 1 ? `desde ayer ${timeLabel(iso)}` : `desde hace ${days} días`
  return { text, isLate: now.getTime() - Date.parse(iso) > DAY }
}

/** The filters as a query string for a link, "?…" or "", leaving out the defaults. */
export function filtersToSearch(filters: Filters, changes: Partial<Filters> = {}): string {
  const { periodo, desde, hasta, accion, area, rack, persona, q, antes } = { ...filters, ...changes }
  const params = new URLSearchParams()
  if (periodo !== '7') params.set('periodo', periodo)
  if (periodo === 'fechas' && desde) params.set('desde', desde)
  if (periodo === 'fechas' && hasta) params.set('hasta', hasta)
  for (const [name, value] of Object.entries({ accion, area, rack, persona, q })) if (value) params.set(name, value)
  if (antes) params.set('antes', String(antes))
  const search = params.toString()
  return search ? `?${search}` : ''
}

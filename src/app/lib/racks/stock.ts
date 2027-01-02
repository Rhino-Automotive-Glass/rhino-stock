import { normalizeRack } from '../pieces/labels.ts'
import { matchesStockSearch } from '../inventory/search.ts'
import type { Area } from './areas.ts'

/** A product in a rack: its pieces with a QR, and the units of the manual count. */
export interface RackProduct {
  etiquetado: string
  withQr: number
  counted: number
  /** The two people who counted it wrote different numbers; `counted` is the first. */
  disagree: boolean
}

export interface RackStock {
  withQr: number
  counted: number
  /** Rows of the manual count in this rack, even those with 0 units. */
  rows: number
  /** The most first. */
  products: RackProduct[]
}

export type StockByRack = Record<string, RackStock>

interface ScannedCount {
  etiquetado: string
  /** Null for pieces in somebody's hand, which are in no rack. */
  ubicacion: string | null
  piezas: number
}

interface CountedRow {
  etiquetado: string
  ubicacion: string | null
  unidades: number | null
  unidades_2: number | null
}

const total = ({ withQr, counted }: { withQr: number; counted: number }) => withQr + counted

/** What is in each rack of the list, and the counted units that are somewhere else. */
export function summarizeStock(scanned: ScannedCount[], counted: CountedRow[], racks: string[]) {
  const products = new Map(racks.map((rack) => [rack, new Map<string, RackProduct>()]))
  const rows = new Map(racks.map((rack) => [rack, 0]))
  const elsewhere = new Map<string, number>()

  const product = (rack: string, etiquetado: string) => {
    const inRack = products.get(rack)!
    if (!inRack.has(etiquetado)) inRack.set(etiquetado, { etiquetado, withQr: 0, counted: 0, disagree: false })
    return inRack.get(etiquetado)!
  }

  for (const { etiquetado, ubicacion, piezas } of scanned) {
    if (ubicacion !== null && products.has(ubicacion)) product(ubicacion, etiquetado).withQr += piezas
  }

  for (const { etiquetado, ubicacion, unidades, unidades_2 } of counted) {
    const units = unidades ?? unidades_2 ?? 0
    const rack = normalizeRack(ubicacion ?? '') ?? 'Sin ubicación'
    if (!products.has(rack)) {
      elsewhere.set(rack, (elsewhere.get(rack) ?? 0) + units)
      continue
    }
    const found = product(rack, etiquetado)
    found.counted += units
    found.disagree ||= unidades !== null && unidades_2 !== null && unidades !== unidades_2
    rows.set(rack, rows.get(rack)! + 1)
  }

  const byRack: StockByRack = {}
  for (const [rack, inRack] of products) {
    const list = [...inRack.values()].sort(
      (a, b) => total(b) - total(a) || a.etiquetado.localeCompare(b.etiquetado, 'es', { numeric: true })
    )
    byRack[rack] = {
      withQr: list.reduce((sum, { withQr }) => sum + withQr, 0),
      counted: list.reduce((sum, { counted }) => sum + counted, 0),
      rows: rows.get(rack)!,
      products: list,
    }
  }

  return {
    byRack,
    elsewhere: [...elsewhere].map(([place, units]) => ({ place, units })).sort((a, b) => b.units - a.units),
  }
}

/** "FW 04491" and "fw04491" are the same search. */
const searchable = (text: string) => text.replace(/\s/g, '').toUpperCase()

export const matchesProduct = (etiquetado: string, query: string) =>
  searchable(etiquetado).includes(searchable(query))

export interface SearchResult {
  units: number
  /** Only racks that have it, the most first. */
  racks: { name: string; units: number }[]
}

/** Where the products whose code contains `query` are. Null when nothing is typed. */
export function searchStock(byRack: StockByRack, query: string): SearchResult | null {
  if (searchable(query) === '') return null

  const racks = Object.entries(byRack)
    .map(([name, { products }]) => ({
      name,
      units: products.filter(({ etiquetado }) => matchesProduct(etiquetado, query)).reduce((sum, p) => sum + total(p), 0),
    }))
    .filter(({ units }) => units > 0)
    .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name, 'es', { numeric: true }))

  return { units: racks.reduce((sum, { units }) => sum + units, 0), racks }
}

/** Match locations or products in one pass. Null stock means location-only search. */
export function searchRackMap(areas: Area[], stock: StockByRack | null, query: string) {
  const found = stock && searchStock(stock, query)
  const productRacks = new Set(found?.racks.map(({ name }) => name))
  const visibleAreas = query.trim() ? areas.map((area) => ({
    ...area,
    racks: area.racks.filter((rack) =>
      matchesStockSearch(query, rack.name, area.name) || productRacks.has(rack.name)
    ),
  })).filter((area) => area.racks.length > 0 || matchesStockSearch(query, area.name)) : areas

  return { visibleAreas, found, productRacks }
}

export function describeSearch({ units, racks }: SearchResult) {
  if (units === 0) return 'Ningún rack tiene ese producto'
  const where = racks.map(({ name, units }) => `${name} (${units})`).join(', ')
  return `${countPieces(units)} en ${racks.length} ${racks.length === 1 ? 'rack' : 'racks'}: ${where}`
}

export const countPieces = (units: number) => `${units} ${units === 1 ? 'pieza' : 'piezas'}`

export function describeRack({ withQr, counted, rows }: RackStock) {
  if (withQr + counted === 0) return rows > 0 ? 'Sin piezas en el conteo manual' : 'Vacío'
  if (counted === 0) return `${countPieces(withQr)} con QR`
  if (withQr === 0) return `${countPieces(counted)} del conteo manual`
  return `${countPieces(withQr + counted)}: ${withQr} con QR y ${counted} del conteo manual`
}

/** A product in one rack, with the numbers of its labels. */
export interface RackContent {
  etiquetado: string
  /** Label numbers, lowest first. */
  pieces: number[]
  /** Rows of the manual count. */
  rows: number
  /** Their units; null when there are none, or when the person may not see them. */
  counted: number | null
}

export function listRackContent(
  rack: string,
  pieces: { id: number; etiquetado: string }[],
  counted: CountedRow[]
): RackContent[] {
  const products = new Map<string, RackContent>()
  const product = (etiquetado: string) => {
    if (!products.has(etiquetado)) products.set(etiquetado, { etiquetado, pieces: [], rows: 0, counted: null })
    return products.get(etiquetado)!
  }

  for (const { id, etiquetado } of pieces) product(etiquetado).pieces.push(id)
  for (const { etiquetado, ubicacion, unidades, unidades_2 } of counted) {
    if (normalizeRack(ubicacion ?? '') !== rack) continue
    const found = product(etiquetado)
    found.rows += 1
    const units = unidades ?? unidades_2
    if (units !== null) found.counted = (found.counted ?? 0) + units
  }

  const totalOf = ({ pieces, counted }: RackContent) => pieces.length + (counted ?? 0)
  return [...products.values()]
    .map((content) => ({ ...content, pieces: content.pieces.sort((a, b) => a - b) }))
    .sort((a, b) => totalOf(b) - totalOf(a) || a.etiquetado.localeCompare(b.etiquetado, 'es', { numeric: true }))
}

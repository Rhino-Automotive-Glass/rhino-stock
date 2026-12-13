import type { PieceEvent, StockPiece } from '@/types/pieces'

// The server runs on UTC, where an evening print would already be tomorrow.
const timeZone = 'America/Mexico_City'
const date = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone })
const dateTime = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone,
})

export const formatDate = (iso: string) => date.format(new Date(iso))
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso))

export function describeStatus({ status, ubicacion }: Pick<StockPiece, 'status' | 'ubicacion'>): string {
  switch (status) {
    case 'printed': return 'Impresa, sin escanear'
    case 'in_rack': return `En rack ${ubicacion}`
    case 'sold': return 'Vendida'
    case 'broken': return 'Rota'
    case 'cancelled': return 'Cancelada'
  }
}

export function describeEvent({ action, ubicacion }: Pick<PieceEvent, 'action' | 'ubicacion'>): string {
  const wasIn = ubicacion ? `, estaba en ${ubicacion}` : ''
  switch (action) {
    case 'printed': return 'Etiqueta impresa'
    case 'reprinted': return 'Etiqueta reimpresa'
    case 'scanned_in': return `Entró al rack ${ubicacion}`
    case 'moved': return `Se movió al rack ${ubicacion}`
    case 'returned': return `Regresó al stock, rack ${ubicacion}`
    case 'sold': return `Vendida${wasIn}`
    case 'broken': return `Rota${wasIn}`
    case 'cancelled': return 'Etiqueta cancelada'
    default: return action
  }
}

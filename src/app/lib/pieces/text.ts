import type { PieceEvent, ScanInResponse, StockPiece } from '@/types/pieces'
import { formatPieceNumber } from './labels.ts'
import type { QueuedScan } from './scan-queue.ts'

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

export function describeEvent({
  action,
  ubicacion,
  etiquetado_antes,
  etiquetado,
}: Pick<PieceEvent, 'action' | 'ubicacion' | 'etiquetado_antes' | 'etiquetado'>): string {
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
    case 'corrected': return `Producto corregido: ${etiquetado_antes} → ${etiquetado}`
    default: return action
  }
}

export const describeNumber = (pieceId: number) => `No. ${formatPieceNumber(pieceId)}`

/** The alert for a scan that did not add the piece, or null if it did. */
export function describeAlert(
  pieceId: number,
  { result, piece, last }: ScanInResponse
): { title: string; detail: string | null } | null {
  const number = describeNumber(pieceId)
  const detail = piece && last
    ? `${piece.etiquetado}. ${describeEvent(last)} · ${formatDateTime(last.created_at)} · ${last.actor}`
    : null

  switch (result) {
    case 'duplicate_same_rack':
    case 'duplicate_other_rack':
      return { title: `${number} ya está en ${piece?.ubicacion}`, detail }
    case 'already_out':
      return { title: `${number} ya salió del stock (${piece?.status === 'broken' ? 'rota' : 'vendida'})`, detail }
    case 'cancelled':
      return { title: `La etiqueta ${number} está cancelada`, detail }
    case 'unknown':
      return { title: `La etiqueta ${number} no existe`, detail }
    case 'unknown_rack':
      return {
        title: `${number} no se guardó: ese rack ya no está en la lista`,
        detail: 'Elige otro rack y escanéala de nuevo.',
      }
    default:
      return null
  }
}

/** One line of the list of scans. Only a scan the server answered is `ok`. */
export function describeScan(scan: QueuedScan): { tone: 'ok' | 'alert' | 'error' | 'waiting'; text: string } {
  const number = describeNumber(scan.pieceId)

  if (scan.state === 'done' && scan.response) {
    const alert = describeAlert(scan.pieceId, scan.response)
    if (alert) return { tone: 'alert', text: `⚠ ${alert.title}` }

    const verb = { added: 'en', moved: 'movida a', returned: 'regresó al stock en' }[scan.response.result as string]
    return { tone: 'ok', text: `✓ ${scan.response.piece?.etiquetado} ${number} ${verb} ${scan.rack}` }
  }

  if (scan.state === 'saving') return { tone: 'waiting', text: `${number} guardando…` }

  const retry = scan.state === 'retrying' ? ', se reintentará solo' : ''
  return { tone: 'error', text: `${number} No guardado. ${scan.message}${retry}` }
}

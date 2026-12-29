import type { PickUpResponse, PieceEvent, ScanInResponse, StockPiece } from '@/types/pieces'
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

export function describeStatus({
  status,
  ubicacion,
  holder,
}: Pick<StockPiece, 'status' | 'ubicacion'> & { holder?: string | null }): string {
  switch (status) {
    case 'printed': return 'Impresa, sin escanear'
    case 'in_rack': return `En rack ${ubicacion}`
    case 'in_hand': return `En mano de ${holder}`
    case 'sold': return 'Vendida'
    case 'broken': return 'Rota'
    case 'cancelled': return 'Cancelada'
  }
}

export function describeEvent({
  action,
  ubicacion,
  actor,
  etiquetado_antes,
  etiquetado,
  rack_antes,
  mano_antes,
  sin_escaneo,
}: Pick<PieceEvent, 'action' | 'ubicacion'> &
  Partial<Pick<PieceEvent, 'actor' | 'etiquetado_antes' | 'etiquetado' | 'rack_antes' | 'mano_antes' | 'sin_escaneo'>>): string {
  const wasIn = ubicacion ? `, estaba en ${ubicacion}` : mano_antes ? `, estaba en la mano de ${mano_antes}` : ''
  switch (action) {
    case 'printed': return 'Etiqueta impresa'
    case 'reprinted': return 'Etiqueta reimpresa'
    case 'scanned_in': return `Entró al rack ${ubicacion}`
    case 'moved': return `Se movió al rack ${ubicacion}${rack_antes ? `, desde ${rack_antes}` : ''}`
    case 'picked_up': return `Levantada de ${rack_antes}${sin_escaneo ? ', sin escanear' : ''}`
    case 'taken': return `Tomada de la mano de ${mano_antes}`
    case 'put_down':
      return `Dejada en ${ubicacion}${mano_antes && mano_antes !== actor ? `, de la mano de ${mano_antes}` : ''}`
    case 'returned': return `Regresó al stock, rack ${ubicacion}`
    case 'sold': return `Vendida${wasIn}`
    case 'broken': return `Rota${wasIn}`
    case 'cancelled': return 'Etiqueta cancelada'
    case 'corrected': return `Producto corregido: ${etiquetado_antes} → ${etiquetado}`
    default: return action
  }
}

/** "RQ00003GT No. 000123", or only the number when the product is not known. */
const named = (etiquetado: string | null | undefined, number: string) => (etiquetado ? `${etiquetado} ${number}` : number)

export const describeNumber = (pieceId: number) => `No. ${formatPieceNumber(pieceId)}`

/**
 * The alert for a scan that did not add the piece, or null if it did. Who may
 * not see the inventory gets no `piece` nor `last`: the text then says what
 * happened, and not which piece, where it is or who had it.
 */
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
      return {
        title: `${number} ya está en ${piece ? piece.ubicacion : result === 'duplicate_same_rack' ? 'este rack' : 'otro rack'}`,
        detail,
      }
    case 'already_out':
      return {
        title: `${number} ya salió del stock${piece ? ` (${piece.status === 'broken' ? 'rota' : 'vendida'})` : ''}`,
        detail,
      }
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

    const verb = { added: 'en', moved: 'movida a', returned: 'regresó al stock en', put_down: 'dejada en' }[
      scan.response.result as string
    ]
    return { tone: 'ok', text: `✓ ${named(scan.response.piece?.etiquetado, number)} ${verb} ${scan.rack}` }
  }

  return describeUnsaved(scan)
}

type Line = { tone: 'ok' | 'alert' | 'error' | 'waiting'; text: string }

/** A scan still waiting for the server, or that it did not take. */
function describeUnsaved(scan: Pick<QueuedScan<unknown>, 'pieceId' | 'state' | 'message'>): Line {
  const number = describeNumber(scan.pieceId)
  if (scan.state === 'saving') return { tone: 'waiting', text: `${number} guardando…` }

  const retry = scan.state === 'retrying' ? ', se reintentará solo' : ''
  return { tone: 'error', text: `${number} No guardado. ${scan.message}${retry}` }
}

/**
 * A scan as it was answered to somebody who may not see the inventory. The list
 * of scans stays in the open app, so what it says of a piece has to go when the
 * permission does.
 */
export const withoutDetails = (scan: QueuedScan): QueuedScan =>
  scan.response ? { ...scan, response: { ...scan.response, piece: null, last: null } } : scan

/** The same for a pick-up. */
export const withoutPickUpDetails = (scan: QueuedScan<PickUpResponse>): QueuedScan<PickUpResponse> =>
  scan.response
    ? {
        ...scan,
        response: { pieces: scan.response.pieces.map((piece) => ({ ...piece, etiquetado: null, rack: null, mano: null })) },
      }
    : scan

/** One line of the list of pick-ups. */
export function describePickUp(scan: QueuedScan<PickUpResponse>): Line {
  const answer = scan.state === 'done' ? scan.response?.pieces[0] : undefined
  if (!answer) return describeUnsaved(scan)

  const number = describeNumber(scan.pieceId)
  const piece = named(answer.etiquetado, number)
  switch (answer.result) {
    case 'picked_up': return { tone: 'ok', text: `✓ ${piece} levantada${answer.rack ? ` de ${answer.rack}` : ''}` }
    case 'taken': return { tone: 'ok', text: `✓ ${piece} tomada de ${answer.mano ?? 'otra mano'}` }
    case 'in_your_hand': return { tone: 'ok', text: `${piece} ya estaba en tu mano` }
    case 'changed_rack': return { tone: 'alert', text: `⚠ ${number} cambió de rack${answer.rack ? `: está en ${answer.rack}` : ''}` }
    case 'held_by_other': return { tone: 'alert', text: `⚠ ${number} está en ${answer.mano ? `la mano de ${answer.mano}` : 'otra mano'}` }
    case 'not_in_stock': return { tone: 'alert', text: `⚠ ${number} todavía no está en un rack: regístrala en Entrada` }
    case 'already_out': return { tone: 'alert', text: `⚠ ${number} ya salió del stock` }
    case 'cancelled': return { tone: 'alert', text: `⚠ La etiqueta ${number} está cancelada` }
    case 'unknown': return { tone: 'alert', text: `⚠ La etiqueta ${number} no existe` }
  }
}

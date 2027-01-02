export type PieceStatus = 'printed' | 'in_rack' | 'in_hand' | 'sold' | 'broken' | 'cancelled'

/** One labelled piece of glass. `id` is the number on the label. */
export interface StockPiece {
  id: number
  product_code_id: string
  etiquetado: string
  status: PieceStatus
  /** Set only while the piece is in a rack. */
  ubicacion: string | null
  /** The email of whoever holds it, only while it is in a hand. */
  holder: string | null
  batch_id: string
  created_by: string
  created_at: string
  updated_at: string
}

export interface PieceEvent {
  action: string
  ubicacion: string | null
  actor: string
  created_at: string
  /** Only for 'corrected': the product before. */
  etiquetado_antes?: string | null
  /** Only for 'corrected': the product after. */
  etiquetado?: string | null
  /** The rack it left: 'picked_up', 'moved'. */
  rack_antes?: string | null
  /** Whose hand it left: 'taken', 'put_down', and 'sold' or 'broken' from a hand. */
  mano_antes?: string | null
  /** Picked up from the rack window on a screen, not scanned. */
  sin_escaneo?: boolean
}

export type ScanInResult =
  | 'added'
  | 'moved'
  | 'returned'
  /** It was in somebody's hand, and is now in the rack. */
  | 'put_down'
  | 'duplicate_same_rack'
  | 'duplicate_other_rack'
  | 'already_out'
  | 'cancelled'
  | 'unknown'
  /** The rack was renamed or deleted while somebody was scanning into it. */
  | 'unknown_rack'

/**
 * The answers below are whole for who may see the inventory. For anybody else
 * the database leaves only `id`, `result` and `problem`, and null in the rest.
 */
export interface ScanInResponse {
  result: ScanInResult
  piece: StockPiece | null
  last: PieceEvent | null
}

export interface ScanOutResponse {
  result: 'saved' | 'conflict'
  pieces: {
    id: number
    etiquetado: string | null
    status: PieceStatus | null
    ubicacion: string | null
    problem: 'not_in_stock' | 'already_out' | 'cancelled' | 'unknown' | null
  }[]
}

export type PickUpResult =
  /** From a rack. */
  | 'picked_up'
  /** From somebody else's hand. */
  | 'taken'
  /** Already in the caller's hand; nothing written. */
  | 'in_your_hand'
  /** In somebody else's hand, and picked on a screen: not taken. */
  | 'held_by_other'
  | 'changed_rack'
  /** Printed, never in a rack. */
  | 'not_in_stock'
  | 'already_out'
  | 'cancelled'
  | 'unknown'

export interface PickUpResponse {
  /** `rack` and `mano`: where the piece was when the request found it. */
  pieces: { id: number; etiquetado: string | null; result: PickUpResult; rack: string | null; mano: string | null }[]
}

export type PutDownResult = 'put_down' | 'not_in_your_hand' | 'no_rack' | 'unknown'

export interface PutDownResponse {
  /** 'unknown_rack': the rack is not in the list; nothing was saved. */
  result: 'saved' | 'unknown_rack'
  pieces: { id: number; etiquetado: string | null; result: PutDownResult; ubicacion: string | null }[]
}

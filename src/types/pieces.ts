export type PieceStatus = 'printed' | 'in_rack' | 'sold' | 'broken' | 'cancelled'

/** One labelled piece of glass. `id` is the number on the label. */
export interface StockPiece {
  id: number
  product_code_id: string
  etiquetado: string
  status: PieceStatus
  /** Set only while the piece is in a rack. */
  ubicacion: string | null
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
}

export type ScanInResult =
  | 'added'
  | 'moved'
  | 'returned'
  | 'duplicate_same_rack'
  | 'duplicate_other_rack'
  | 'already_out'
  | 'cancelled'
  | 'unknown'
  /** The rack was renamed or deleted while somebody was scanning into it. */
  | 'unknown_rack'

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
    problem: 'already_out' | 'cancelled' | 'unknown' | null
  }[]
}

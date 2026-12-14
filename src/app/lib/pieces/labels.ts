/** Size of one printed label. Change it here if the printer uses another one. */
export const LABEL = { widthMm: 60, heightMm: 30, qrMm: 24 } as const

// Printed on every label, so it must keep working for as long as they exist.
const PIECE_URL = 'https://stock.app.rhinoautoglass.mx/p/'

/** What the QR code holds: any phone camera opens the page of the piece. */
export const pieceUrl = (id: number) => `${PIECE_URL}${id}`

/** 123 -> "000123" */
export const formatPieceNumber = (id: number) => String(id).padStart(6, '0')

// Up to 15 digits: every such number is exact in JavaScript.
const toPieceId = (digits: string) => (/^[1-9]\d{0,14}$/.test(digits) ? Number(digits) : null)

/** The piece number in a scanned QR code, or null if it is not one of our labels. */
export function parseScannedPiece(text: string): number | null {
  return text.startsWith(PIECE_URL) ? toPieceId(text.slice(PIECE_URL.length)) : null
}

/** The piece number as a person types it: "123", "000123" or "No. 000123". */
export function parseTypedPiece(text: string): number | null {
  return toPieceId(text.trim().replace(/^no\.?\s*/i, '').replace(/^0+/, ''))
}

/** "a  14" -> "A 14", same as the database. Null when it is empty or longer than 40. */
export function normalizeRack(text: string): string | null {
  const rack = text.replace(/\s+/g, ' ').trim().toUpperCase()
  return rack.length >= 1 && rack.length <= 40 ? rack : null
}

/** "a15, A16" -> ["A15", "A16"], each one once. Null when one of them is too long. */
export function parseRacks(text: string): string[] | null {
  const typed = text.split(/[,;\n]/).filter((name) => name.trim() !== '')
  const racks = typed.map(normalizeRack).filter((rack) => rack !== null)
  return racks.length === typed.length ? [...new Set(racks)] : null
}

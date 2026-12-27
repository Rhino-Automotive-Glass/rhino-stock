// What a label's QR code holds and what a scanned code means, for one
// installation. The label number rules, its six-digit formatter and the
// physical size stay in labels.ts (pinned by the platform, unchanged): this
// module only adds the installation's origins.
//
// A label holds `<Stock origin>/p/<number>`. A scan accepts exactly the
// installation's scan origins (installation.ts): its own Stock origin, and
// for the rhino installation alone the origin of the labels printed before
// Phase 2. A code with another origin and a piece-like path is a foreign
// label: the scanner refuses it before anything is looked up or changed,
// even when the number matches a piece of this installation.

import type { StockInstallation } from '../deployment/installation.ts'

// Up to 15 digits, no leading zero: what labels.ts accepts from a scan.
const PIECE_NUMBER = /^[1-9]\d{0,14}$/

export type ScannedCode =
  /** One of this installation's labels. */
  | { kind: 'piece'; pieceId: number }
  /** A Stock label of another installation (or another origin): never looked up. */
  | { kind: 'foreign' }
  /** Any other QR code. */
  | { kind: 'unknown' }

/** What the QR code of a new label holds. */
export function labelUrl(pieceId: number, installation: Pick<StockInstallation, 'stockOrigin'>): string {
  if (!Number.isSafeInteger(pieceId) || !PIECE_NUMBER.test(String(pieceId))) {
    throw new Error('A label number is a positive integer of at most 15 digits')
  }
  return `${installation.stockOrigin}/p/${pieceId}`
}

/** The meaning of a scanned QR code's text for this installation. */
export function readScannedCode(text: string, installation: Pick<StockInstallation, 'scanOrigins'>): ScannedCode {
  // Exactly `<origin>/p/<number>`, as printed: no other spelling, path,
  // query, fragment or trailing slash, so nothing else can pass for a label.
  for (const origin of installation.scanOrigins) {
    const prefix = `${origin}/p/`
    if (text.startsWith(prefix)) {
      const number = text.slice(prefix.length)
      if (PIECE_NUMBER.test(number)) return { kind: 'piece', pieceId: Number(number) }
    }
  }
  return isForeignLabel(text, installation.scanOrigins) ? { kind: 'foreign' } : { kind: 'unknown' }
}

/**
 * A web address whose path is a piece page, on an origin that is not one of
 * ours. Our own origin written differently (capitals, leading zeros, a
 * trailing slash) is not foreign: it is not a label at all, as before.
 */
function isForeignLabel(text: string, scanOrigins: readonly string[]): boolean {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return false
  }
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    !scanOrigins.includes(url.origin) &&
    /^\/p\/\d{1,15}\/?$/.test(url.pathname)
  )
}

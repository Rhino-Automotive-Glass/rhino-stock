import type { ProductErrorBody, ProductErrorCode } from '@/types/products'
import type { Saved } from '../../pieces/client.ts'
import { isUuid } from '../../pieces/uuid.ts'

/**
 * A confirmation that was sent and nobody knows how it ended. Kept until
 * somebody does, also if the page is reloaded, so that the same request can
 * ask again: the database gives the first answer, or does it now, once. It
 * names a preview and holds nothing of the file or the products.
 */
export interface PendingImport {
  userId: string
  requestId: string
  previewId: string
  digest: string
  /**
   * After it was sent, this person or session was refused. That says nothing
   * of what the first delivery did, but it takes back the "yes, import": it is
   * never sent again. What happened is asked by withdrawing the preview.
   */
  isDenied?: true
}

const KEY = 'stock-import-pending'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** This tab's own storage, or null when the browser refuses it. */
export function tabStorage(): Store | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** This person's, or null. Another person's is forgotten: the device is shared. */
export function readPending(store: Store, userId: string): PendingImport | null {
  try {
    const found = JSON.parse(store.getItem(KEY) ?? 'null') as PendingImport | null
    if (found?.userId === userId && isUuid(found.requestId) && isUuid(found.previewId) && typeof found.digest === 'string') {
      return found
    }
    store.removeItem(KEY)
  } catch {
    // Private windows may refuse storage: then only a reload loses it.
  }
  return null
}

export function writePending(store: Store, pending: PendingImport | null) {
  try {
    if (pending) store.setItem(KEY, JSON.stringify(pending))
    else store.removeItem(KEY)
  } catch {
    // The same.
  }
}

/** The permission or the session was lost while one had no answer. */
export function denyPending(store: Store, userId: string) {
  const pending = readPending(store, userId)
  if (pending) writePending(store, { ...pending, isDenied: true })
}

/**
 * Refusals that the database gives only after looking for an earlier answer to
 * the same request, and that no later delivery of it can escape: they settle
 * an earlier one too.
 */
const SETTLES_EARLIER: readonly (ProductErrorCode | undefined)[] = [
  'preview_unavailable', 'preview_mismatch', 'preview_stale', 'request_reused',
]

/**
 * What is still pending after an answer to `sent`; null when it is settled.
 * `isFirst`: this was its only delivery. Then a refusal is the whole story:
 * nothing was imported, and nothing may be offered again. After a delivery
 * without an answer, being refused now does not say what that one did.
 */
export function afterAnswer(sent: PendingImport, isFirst: boolean, saved: Saved<unknown>): PendingImport | null {
  if (saved.ok) return null
  if (saved.retry) return sent
  if (saved.isUnclear) return { ...sent, isDenied: true }
  const code = (saved.body as Partial<ProductErrorBody> | null | undefined)?.code
  // An answer that is neither the sign-in page nor this app's: something in between.
  if (saved.body !== undefined && !code) return sent
  if (isFirst || SETTLES_EARLIER.includes(code)) return null
  return { ...sent, isDenied: true }
}

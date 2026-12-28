import type { Saved } from '../pieces/client.ts'
import type { FieldError, Product, ProductErrorBody, ProductErrorCode } from '@/types/products'

/** What a failed change means for the screen. */
export type ProductProblem =
  /** Nobody knows if it was saved. The same request again is safe. */
  | { kind: 'retry'; message: string }
  /** Not this session's any more: the catalog and the form must go. */
  | { kind: 'locked'; message: string }
  | { kind: 'fields'; message: string; errors: FieldError[] }
  | { kind: 'stale'; message: string; current: Product }
  /** Only when importing: the file must be reviewed again. Nothing was imported. */
  | { kind: 'review'; message: string }
  | { kind: 'refused'; message: string }

const LOCKED: readonly (ProductErrorCode | undefined)[] = [
  'signed_out', 'session_changed', 'forbidden', 'unsupported', 'inconsistent',
]

const REVIEW: readonly (ProductErrorCode | undefined)[] = ['preview_unavailable', 'preview_mismatch', 'preview_stale']

export function readProblem({ retry, message, body }: Extract<Saved<unknown>, { ok: false }>): ProductProblem {
  if (retry) return { kind: 'retry', message }
  // Without a body, the request ended in the sign-in page.
  if (body === undefined) return { kind: 'locked', message }

  const { code, errors, current } = (body ?? {}) as Partial<ProductErrorBody>
  if (LOCKED.includes(code)) return { kind: 'locked', message }
  if (REVIEW.includes(code)) return { kind: 'review', message }
  if (code === 'stale_version' && current) return { kind: 'stale', message, current }
  if ((code === 'invalid' || code === 'taken') && errors?.length) return { kind: 'fields', message, errors }
  return { kind: 'refused', message }
}

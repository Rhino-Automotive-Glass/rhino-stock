import { answerImportPreview } from '@/app/lib/products/import/server'

// Seconds: receiving, reading and checking a file have shorter limits of their own.
export const maxDuration = 40

/**
 * What importing a file would do. Changes no product.
 * `POST ?actor_id=…&format=csv|xlsx`, with the file as the body.
 */
export const POST = answerImportPreview

import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { getProductAccess } from '@/app/lib/products/access'
import { explainProductError, refusal, type Refusal } from '@/app/lib/products/errors'
import { isStorable, type TypedValues } from '@/app/lib/products/values'
import { createClient } from '@/app/lib/supabase/server'
import type { ProductErrorCode } from '@/types/products'

export type Supabase = Awaited<ReturnType<typeof createClient>>
type Body = Record<string, unknown>

// A catalog belongs to the session that asked for it: nothing may keep it.
export const answer = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export const refuse = ({ status, body }: Refusal) => answer(body, status)

/** The page that sends the request is this app's own. Browsers always say it with a change. */
function isSameOrigin(request: Request) {
  const origin = request.headers.get('origin')
  if (origin === null) return true
  try {
    return new URL(origin).host === request.headers.get('host')
  } catch {
    return false
  }
}

/** Who may administer products in this installation, or the refusal to answer with. */
async function checkManager(supabase: Supabase): Promise<{ userId: string } | { refused: Refusal }> {
  const { userId, permissions } = await getCurrentUser(supabase)
  if (!userId) return { refused: refusal('signed_out') }
  if (permissions.canManageProducts) return { userId }
  const { status } = await getProductAccess(supabase)
  // 'ready' here contradicts the permissions just read: one of the two failed.
  return { refused: refusal(status === 'permission' ? 'forbidden' : status === 'ready' ? 'unavailable' : status) }
}

/** The same, for a request that changes something: only from this app. */
export async function checkChange(
  request: Request
): Promise<{ supabase: Supabase; userId: string } | { refused: Refusal }> {
  if (!isSameOrigin(request)) return { refused: refusal('cross_origin') }
  const supabase = await createClient()
  const manager = await checkManager(supabase)
  return 'refused' in manager ? manager : { supabase, userId: manager.userId }
}

/** For the screen to ask whether what it shows still belongs to this session. */
export async function answerAccess() {
  try {
    const manager = await checkManager(await createClient())
    return 'refused' in manager ? refuse(manager.refused) : answer({ actor_id: manager.userId })
  } catch (error) {
    console.error('Error checking product access:', error)
    return refuse(refusal('unavailable'))
  }
}

/**
 * Answers a change of the catalog: only from this app, for a person who may
 * administer products, and for the account that started it (`actor_id`). The
 * database checks the installation and the permission again. `change` returns
 * the call to one database function, or null when the body is not valid.
 * `words` replaces what a refusal says where the usual text would not fit.
 */
export async function answerProductChange(
  request: Request,
  change: (supabase: Supabase, body: Body) => PromiseLike<{ data: unknown; error: { code?: string; message: string; details?: unknown } | null }> | null,
  success = 200,
  words: Partial<Record<ProductErrorCode, string>> = {}
) {
  const reply = (refused: Refusal) => {
    const error = words[refused.body.code]
    return refuse(error ? { ...refused, body: { ...refused.body, error } } : refused)
  }
  try {
    const manager = await checkChange(request)
    if ('refused' in manager) return reply(manager.refused)

    const body: unknown = await request.json().catch(() => null)
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return reply(refusal('invalid_request'))
    if ((body as Body).actor_id !== manager.userId) return reply(refusal('session_changed'))

    const call = change(manager.supabase, body as Body)
    if (!call) return reply(refusal('invalid_request'))

    const { data, error } = await call
    if (!error) return answer(data as object, success)
    const refused = explainProductError(error)
    if (!refused) console.error('Error changing a product:', error.code, error.message)
    return reply(refused ?? refusal('failed'))
  } catch (error) {
    console.error('Error changing a product:', error)
    return reply(refusal('failed'))
  }
}

export const isText = (value: unknown): value is string => typeof value === 'string' && isStorable(value)

/**
 * The name and barcode of a body, or null. Both must be there, as text or
 * null: a change replaces both, so one left out must not clear it, and a
 * number has already lost its zeros.
 */
export function readTyped({ name, barcode }: Body): { [field in keyof TypedValues]: string | null } | null {
  if ((name !== null && !isText(name)) || (barcode !== null && !isText(barcode))) return null
  return { name, barcode }
}

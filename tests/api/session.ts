// Signed-in requests for the API and browser tests, and read-only SQL. Safe
// for every test instance, a verified pre-provisioned target included: nothing
// here writes to the database. The destructive helpers (raw SQL, printing
// straight in the database, resetting racks) are in fixtures.ts.
//
// The instance (tests/app/instance.ts) gives the app origin, the local
// Supabase endpoints and the installation the app is built as, so the cookies
// are the ones the app itself sets on that origin. The password exists only in
// the test fixtures.
import { createServerClient } from '@supabase/ssr'
import { execFileSync } from 'node:child_process'
import { cookieOptions, testInstance, testLabelUrl, type TestInstance } from '../app/instance.ts'

export const instance = testInstance()
export const APP = instance.appOrigin
/** The product name the app shows: "Rhino Stock", "Alfa Stock", "Stock". */
export const PRODUCT_NAME = instance.branding.productName
/** What this installation's label for a piece holds (Rhino: the production URL, unchanged). */
export const labelOf = (pieceId: number) => testLabelUrl(instance, pieceId)
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Matches exactly this path on the app's origin, e.g. at('/racks'). */
export const at = (path: string) => new RegExp(`^${escape(APP + path)}$`)
/** Matches text that contains this, e.g. the product name inside the header link. */
export const containing = (text: string) => new RegExp(escape(text))

export type Role =
  | 'super_admin' | 'admin' | 'editor' | 'quality_assurance' | 'approver' | 'viewer' | 'norole'

/** One read-only query on the test database; returns the unaligned output. */
export const sqlRead = (query: string) =>
  execFileSync('psql', [instance.supabase.dbUrl, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', query], {
    encoding: 'utf8',
    env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' },
  }).trim()

/** The session cookies the app itself would set after signing in. */
export async function signInCookies(role: Role, on: TestInstance = instance): Promise<{ name: string; value: string }[]> {
  const jar = new Map<string, string>()
  const supabase = createServerClient(on.supabase.apiUrl, on.supabase.anonKey, {
    cookieOptions: cookieOptions(on),
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  })
  const { error } = await supabase.auth.signInWithPassword({
    email: `${role}@example.test`, password: 'local-only-pw',
  })
  if (error) throw error
  // The cookies are written by an auth listener, right after sign-in resolves.
  await new Promise((resolve) => setTimeout(resolve, 50))
  return [...jar].map(([name, value]) => ({ name, value }))
}

/** A fetch that is signed in as the given role. */
export async function signIn(role: Role) {
  const cookie = (await signInCookies(role))
    .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)
    .join('; ')
  return (path: string, init: RequestInit = {}) =>
    fetch(APP + path, {
      redirect: 'manual',
      ...init,
      headers: { cookie, 'content-type': 'application/json' },
    })
}

export const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

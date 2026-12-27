// Synthetic Supabase API keys, made at run time: the right shape, signed by
// nobody. Never put a real key in a test.
import { randomBytes } from 'node:crypto'

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const SIGNATURE_BYTES = { HS256: 32, ES256: 64, RS256: 256 }

export function syntheticJwt(claims: Record<string, unknown>, alg: keyof typeof SIGNATURE_BYTES = 'HS256') {
  return `${part({ alg, typ: 'JWT' })}.${part(claims)}.${randomBytes(SIGNATURE_BYTES[alg]).toString('base64url')}`
}

/** A hosted project's legacy anon key. */
export const hostedAnonKey = (ref: string) => syntheticJwt({ iss: 'supabase', ref, role: 'anon', iat: 1, exp: 4102444800 })
/** What the Supabase CLI prints for a local project with its own signing key. */
export const localAnonKey = () => syntheticJwt({ iss: 'supabase-demo', role: 'anon', exp: 4102444800 }, 'ES256')

const random = (length: number) => randomBytes(length).toString('hex').slice(0, length)
export const publishableKey = () => `sb_publishable_${random(22)}_${random(8)}`
/** The shape of a secret key. Not one. */
export const secretKeyMarker = () => `sb_secret_${random(22)}_${random(8)}`

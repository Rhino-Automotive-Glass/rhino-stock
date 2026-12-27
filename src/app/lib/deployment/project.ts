// The Supabase project of this build and its public key, checked before
// anything is bundled (next.config.ts) and before any client is created.
//
// NEXT_PUBLIC_* values end up in the browser's JavaScript, so a privileged key
// in one of them is published. Only a publishable key or a legacy anon JWT is
// accepted; everything else is refused. Messages never repeat a value.
//
// Claims are read without checking the signature: they catch a wrong setting,
// they prove nothing. A publishable key names no project at all, and a custom
// domain does not say which project is behind it: whoever deploys must check
// that binding against the live project (docs/deployment/README.md).
//
// The general shape of the URL (hosts, IP addresses, credentials) is
// @rhino-automotive-glass/auth-ui's rule. Here: only what is needed to tell
// which project it is.
import { StockDeploymentError } from './errors.ts'

/** Rhino's shared production project; no other installation may use it (same constant in Access). */
export const RHINO_PROJECT_REF = 'uzgomevojvzdzfunjhdr'

const URL_NAME = 'NEXT_PUBLIC_SUPABASE_URL'
const KEY_NAME = 'NEXT_PUBLIC_SUPABASE_ANON_KEY'

export interface StockProject {
  /** The project's origin. */
  readonly url: string
  /** The public key: publishable, or a legacy anon JWT. */
  readonly key: string
}

const isLoopbackHost = (hostname: string) =>
  hostname === 'localhost' || hostname.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/.test(hostname) || hostname === '[::1]'

/** A base64url JSON object, or null. */
function decodeObject(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Signature length of each algorithm Supabase signs its API keys with. */
const SIGNATURE: Record<string, RegExp> = {
  HS256: /^[\w-]{43}$/,
  ES256: /^[\w-]{86}$/,
  RS256: /^[\w-]{342,}$/,
}

/** The claims of a complete, signed JWT; null for anything else. */
function jwtClaims(key: string): Record<string, unknown> | null {
  const parts = key.split('.')
  if (parts.length !== 3 || !parts.every((part) => /^[\w-]+$/.test(part))) return null
  const alg = decodeObject(parts[0])?.alg
  if (typeof alg !== 'string' || !Object.hasOwn(SIGNATURE, alg) || !SIGNATURE[alg].test(parts[2])) return null
  return decodeObject(parts[1])
}

/**
 * True when the text holds a secret key, or a JWT with a role other than anon.
 * For the settings that are not a key at all: a key pasted into the wrong
 * variable would be published just the same.
 */
export function holdsPrivilegedKey(text: string): boolean {
  if (/sb_secret_/i.test(text)) return true
  // Every JSON object starts with "eyJ" in base64url: the claims of any JWT in the text.
  return (text.match(/eyJ[\w-]+/g) ?? []).some((part) => {
    const role = decodeObject(part)?.role
    return role !== undefined && role !== 'anon'
  })
}

function parseProject(value: string): { origin: string; loopback: boolean; ref: string | undefined } {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new StockDeploymentError(URL_NAME, 'must be the project’s URL, such as https://<project ref>.supabase.co')
  }
  if (value.toLowerCase().replace(/\/$/, '') !== url.origin || url.hostname.endsWith('.')) {
    throw new StockDeploymentError(URL_NAME, 'must be only the project’s origin, with no spaces, path, query or fragment')
  }
  const loopback = isLoopbackHost(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new StockDeploymentError(URL_NAME, 'must use https (http only for a loopback project)')
  }
  let ref: string | undefined
  if (/(^|\.)supabase\.(co|in)$/.test(url.hostname)) {
    ref = /^([a-z0-9]{20})\.supabase\.(co|in)$/.exec(url.hostname)?.[1]
    if (!ref) throw new StockDeploymentError(URL_NAME, 'must be https://<project ref>.supabase.co, with the 20-character project ref')
  }
  return { origin: url.origin, loopback, ref }
}

/**
 * The project and key of this build, or an error. `appLoopback`: the app
 * itself runs on this computer, so its project must too, and the reverse.
 * `rhino`: this is the rhino installation.
 */
export function resolveProject(
  url: string | undefined,
  key: string | undefined,
  { appLoopback, rhino }: { appLoopback: boolean; rhino: boolean },
): StockProject {
  if (!url) throw new StockDeploymentError(URL_NAME, 'is required')
  const project = parseProject(url)
  if (project.loopback !== appLoopback) {
    throw new StockDeploymentError(URL_NAME, appLoopback
      ? 'must be a loopback project: this app’s own origin is a loopback test origin'
      : 'must be a hosted https project: this app’s own origin is not a loopback test origin')
  }
  const rhinoOnly = 'belongs to Rhino’s shared project, which only the rhino installation may use'
  if (!rhino && project.ref === RHINO_PROJECT_REF) throw new StockDeploymentError(URL_NAME, rhinoOnly)

  if (!key || key.trim() === '') throw new StockDeploymentError(KEY_NAME, 'is required')
  if (/sb_secret_/i.test(key)) {
    throw new StockDeploymentError(KEY_NAME, 'is a secret key, which must never be public: use the publishable or anon key, and rotate this one if it was ever built or shared')
  }
  if (/\s/.test(key)) throw new StockDeploymentError(KEY_NAME, 'must not contain spaces or line breaks')
  // sb_publishable_<22 characters>_<8-character checksum>
  if (/^sb_publishable_[\w-]{22}_[\w-]{8}$/.test(key)) return Object.freeze({ url: project.origin, key })

  const claims = jwtClaims(key)
  if (!claims) throw new StockDeploymentError(KEY_NAME, 'is not a complete Supabase publishable key or anon key')
  if (claims.role !== 'anon') {
    throw new StockDeploymentError(KEY_NAME, 'is not the anon key (its role is another one): use the publishable or anon key, and rotate this one if it was ever built or shared')
  }
  if (!rhino && claims.ref === RHINO_PROJECT_REF) throw new StockDeploymentError(KEY_NAME, rhinoOnly)
  if (project.loopback) {
    // The Supabase CLI's keys name no project; a hosted project's always do.
    if (claims.ref !== undefined) throw new StockDeploymentError(KEY_NAME, 'belongs to a hosted project, not to this loopback one')
  } else if (typeof claims.ref !== 'string' || !/^[a-z0-9]{20}$/.test(claims.ref)) {
    throw new StockDeploymentError(KEY_NAME, 'names no hosted project: it is a local test key, not this project’s')
  } else if (project.ref !== undefined && claims.ref !== project.ref) {
    throw new StockDeploymentError(KEY_NAME, 'belongs to another project than NEXT_PUBLIC_SUPABASE_URL')
  }
  return Object.freeze({ url: project.origin, key })
}

// Which Stock installation this build is: one customer, one Supabase project,
// one Stock origin. Resolved once from build-time settings (env.ts) and
// validated by next.config.ts, so a misconfigured build fails instead of
// falling back to another installation. Pure: no Next.js, no globals, so the
// proxy, route handlers, client components, next.config.ts and node --test
// all use the same rules.
//
// Authentication settings are the shared Phase 2 contract of
// @rhino-automotive-glass/auth-ui (authDeploymentFromEnv): this module adds
// only what is Stock's own: the label origin, the origins whose labels a scan
// accepts, and the project's public key (project.ts). Branding is separate
// (branding.ts) and never decides any of it.

import {
  authDeploymentFromEnv,
  type AuthDeployment,
} from '@rhino-automotive-glass/auth-ui/deployment'
import type { StockEnv } from './env.ts'
import { StockDeploymentError } from './errors.ts'
import { holdsPrivilegedKey, resolveProject, type StockProject } from './project.ts'

export { StockDeploymentError }

/**
 * Where Rhino's labels point. Printed on real labels since 2026-12-12, so it
 * must keep opening pieces for the rhino installation, and only for it.
 */
export const LEGACY_RHINO_STOCK_ORIGIN = 'https://stock.app.rhinoautoglass.mx'
export const RHINO_CUSTOMER_ID = 'rhino'

export interface StockInstallation {
  /** The installation ID (`NEXT_PUBLIC_CUSTOMER_ID`). */
  readonly customerId: string
  /**
   * The auth-ui deployment for the proxy, callback, clients and forms.
   * `undefined` only in the explicit Rhino compatibility mode
   * (`rhino-legacy`), which keeps auth-ui's 0.9.x behavior.
   */
  readonly auth: AuthDeployment | undefined
  /** The Supabase project and public key every client uses, already checked. */
  readonly supabase: StockProject
  /** This Stock app's canonical origin. Every label printed from now on points here. */
  readonly stockOrigin: string
  /** This installation's Access, for the menu link; undefined when not configured. */
  readonly accessOrigin: string | undefined
  /** The exact origins whose `/p/<number>` labels a scan accepts. */
  readonly scanOrigins: readonly string[]
  /** True for the rhino installation alone: its printed labels keep working. */
  readonly acceptsLegacyRhinoLabels: boolean
}

const read = (env: StockEnv, name: keyof StockEnv) => {
  const value = env[name]
  return value === undefined || value === null || value === '' ? undefined : value
}

const isLoopback = (origin: string) => {
  const { hostname } = new URL(origin)
  return hostname === 'localhost' || hostname.endsWith('.localhost')
}

/**
 * The installation described by the build-time settings. Throws
 * AuthDeploymentError (from auth-ui) or StockDeploymentError; there is no
 * default installation, no production fallback and nothing inferred from
 * request headers, the product source or branding.
 */
export function resolveStockInstallation(env: StockEnv): StockInstallation {
  // First of all: a privileged key pasted into any other public setting.
  for (const [name, value] of Object.entries(env)) {
    if (name !== 'NEXT_PUBLIC_SUPABASE_ANON_KEY' && typeof value === 'string' && holdsPrivilegedKey(value)) {
      throw new StockDeploymentError(name, 'holds a secret or service role key, which must never be public')
    }
  }

  // Validates the customer ID, every origin, the cookie mode and domain and
  // the shape of the Supabase URL.
  const auth = authDeploymentFromEnv({
    NEXT_PUBLIC_CUSTOMER_ID: env.NEXT_PUBLIC_CUSTOMER_ID,
    NEXT_PUBLIC_SITE_URL: env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_ACCESS_URL: env.NEXT_PUBLIC_ACCESS_URL,
    NEXT_PUBLIC_STOCK_URL: env.NEXT_PUBLIC_STOCK_URL,
    NEXT_PUBLIC_AUTH_COOKIE_MODE: env.NEXT_PUBLIC_AUTH_COOKIE_MODE,
    NEXT_PUBLIC_AUTH_COOKIE_DOMAIN: env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
    NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL,
  })

  // authDeploymentFromEnv requires it in deployment mode and requires
  // `rhino` in rhino-legacy mode.
  const customerId = read(env, 'NEXT_PUBLIC_CUSTOMER_ID')!

  const stockValue = read(env, 'NEXT_PUBLIC_STOCK_URL')
  if (!stockValue) {
    throw new StockDeploymentError('NEXT_PUBLIC_STOCK_URL', 'is required: it is this app’s origin and the one printed on labels')
  }
  // Already parsed and refused by auth-ui when it is not a canonical origin.
  const stockOrigin = new URL(stockValue).origin
  const siteValue = read(env, 'NEXT_PUBLIC_SITE_URL')
  const accessValue = read(env, 'NEXT_PUBLIC_ACCESS_URL')
  const accessOrigin = accessValue === undefined ? undefined : new URL(accessValue).origin

  if (auth) {
    if (auth.siteOrigin !== stockOrigin) {
      // The Access build of the same installation sets SITE_URL to Access.
      throw new StockDeploymentError('NEXT_PUBLIC_SITE_URL', 'must equal NEXT_PUBLIC_STOCK_URL in the Stock app')
    }
  } else {
    // A loopback site is Rhino on this computer: it still prints the labels of
    // NEXT_PUBLIC_STOCK_URL, and only a loopback project may back it.
    if (siteValue !== undefined && new URL(siteValue).origin !== stockOrigin && !isLoopback(siteValue)) {
      throw new StockDeploymentError('NEXT_PUBLIC_SITE_URL', 'must equal NEXT_PUBLIC_STOCK_URL in the Stock app')
    }
    if (accessOrigin === stockOrigin) {
      throw new StockDeploymentError('NEXT_PUBLIC_STOCK_URL', 'must differ from NEXT_PUBLIC_ACCESS_URL')
    }
    if (accessOrigin !== undefined && isLoopback(accessOrigin) !== isLoopback(stockOrigin)) {
      throw new StockDeploymentError('NEXT_PUBLIC_ACCESS_URL', 'must be a loopback test origin exactly when NEXT_PUBLIC_STOCK_URL is one')
    }
  }

  const supabase = resolveProject(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    appLoopback: isLoopback(siteValue ?? stockOrigin),
    rhino: customerId === RHINO_CUSTOMER_ID,
  })

  // Rhino ownership comes from the installation ID alone: never from the
  // product source (a customer may use a Rhino-compatible catalog), the
  // branding or the request.
  const acceptsLegacyRhinoLabels = customerId === RHINO_CUSTOMER_ID
  const scanOrigins = Object.freeze(
    [...new Set([stockOrigin, ...(acceptsLegacyRhinoLabels ? [LEGACY_RHINO_STOCK_ORIGIN] : [])])]
  )

  return Object.freeze({ customerId, auth, supabase, stockOrigin, accessOrigin, scanOrigins, acceptsLegacyRhinoLabels })
}

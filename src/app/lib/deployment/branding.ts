// What this installation looks like: its name, organization, mark and sign-in
// background, from the same build-time variables as Access
// (rhino-access app/lib/branding.ts). Without any, Stock is neutral: "Stock",
// no organization, the box mark. An installation never inherits another one's
// brand, and branding never decides access, cookies, redirects or which
// labels a scan accepts (installation.ts does).
//
// - NEXT_PUBLIC_BRAND_PROFILE          a committed profile: `rhino`. Unknown names fail the build.
// - NEXT_PUBLIC_BRAND_NAME             short brand before "Stock", e.g. "Rhino"
// - NEXT_PUBLIC_BRAND_ORGANIZATION     legal name, for the sign-in background's description
// - NEXT_PUBLIC_BRAND_LOGO             square logo: a path under /public or an https URL
// - NEXT_PUBLIC_BRAND_AUTH_BACKGROUND  sign-in background: same rules
//
// Individual variables override the profile.

import type { StockEnv } from './env.ts'

export interface Branding {
  /** Short brand, e.g. "Rhino"; null when neutral. */
  readonly name: string | null
  /** "Rhino Stock", or "Stock". */
  readonly productName: string
  readonly organization: string | null
  /** Logo; null shows Stock's box mark. */
  readonly logo: string | null
  readonly authBackground: string
  /** The browser title of the home page. */
  readonly title: string
  readonly description: string
}

interface Profile {
  name: string | null
  organization: string | null
  logo: string | null
  authBackground: string
  /** Appended to the product name in the home page title. */
  tagline: string
  description: string
}

// Rhino's profile keeps Rhino Stock exactly as it was before Phase 2: the
// same texts, the box mark (no logo) and the same sign-in photograph.
const PROFILES: Record<string, Profile> = {
  rhino: {
    name: 'Rhino',
    organization: 'Rhino Automotive Glass',
    logo: null,
    authBackground: '/parabrisas-medallones-van-camioneta-autobuses.webp',
    tagline: 'Sistema de Inventario de Vidrio Automotriz',
    description: 'Sistema de gestion de inventario para vidrio automotriz',
  },
}

const NEUTRAL: Profile = {
  name: null,
  organization: null,
  logo: null,
  authBackground: '/branding/auth-background.svg',
  tagline: 'Sistema de Inventario',
  description: 'Sistema de gestión de inventario',
}

function text(value: string | undefined, label: string): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if (trimmed.length > 60 || /[\r\n<>]/.test(trimmed)) throw new Error(`${label} must be one line of at most 60 characters`)
  return trimmed
}

/** A site path ("/logo.png") or an https URL; anything else is refused. */
export function imageSource(value: string | undefined, label: string): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if (/^\/(?!\/)[^\s?#\\]*$/.test(trimmed)) return trimmed
  try {
    const url = new URL(trimmed)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    /* refused below */
  }
  throw new Error(`${label} must be a path under /public or an https URL`)
}

export function resolveBranding(env: StockEnv): Branding {
  const profileName = env.NEXT_PUBLIC_BRAND_PROFILE?.trim()
  let base = NEUTRAL
  if (profileName) {
    const profile = Object.prototype.hasOwnProperty.call(PROFILES, profileName) ? PROFILES[profileName] : undefined
    if (!profile) throw new Error(`Unknown NEXT_PUBLIC_BRAND_PROFILE "${profileName.slice(0, 40)}"`)
    base = profile
  }
  const name = text(env.NEXT_PUBLIC_BRAND_NAME, 'NEXT_PUBLIC_BRAND_NAME') ?? base.name
  const productName = name ? `${name} Stock` : 'Stock'
  return Object.freeze({
    name,
    productName,
    organization: text(env.NEXT_PUBLIC_BRAND_ORGANIZATION, 'NEXT_PUBLIC_BRAND_ORGANIZATION') ?? base.organization,
    logo: imageSource(env.NEXT_PUBLIC_BRAND_LOGO, 'NEXT_PUBLIC_BRAND_LOGO') ?? base.logo,
    authBackground:
      imageSource(env.NEXT_PUBLIC_BRAND_AUTH_BACKGROUND, 'NEXT_PUBLIC_BRAND_AUTH_BACKGROUND') ?? base.authBackground,
    title: `${productName} - ${base.tagline}`,
    description: base.description,
  })
}

/** "Pieza - Rhino Stock": the browser title of a section. */
export const pageTitle = (branding: Branding, section: string) => `${section} - ${branding.productName}`

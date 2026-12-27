// Every build-time setting Stock reads, by its literal name. Next.js inlines
// NEXT_PUBLIC_* values into client bundles only for literal
// `process.env.NEXT_PUBLIC_X` references, so they are listed one by one here
// and nowhere else reads them. next.config.ts validates the same values, so a
// build with missing or invalid settings fails before anything is inlined.
//
// No request header, query string, product source or branding value ever
// chooses the installation: it is fixed when the app is built.

export interface StockEnv {
  NEXT_PUBLIC_CUSTOMER_ID?: string
  NEXT_PUBLIC_SITE_URL?: string
  NEXT_PUBLIC_ACCESS_URL?: string
  NEXT_PUBLIC_STOCK_URL?: string
  NEXT_PUBLIC_AUTH_COOKIE_MODE?: string
  NEXT_PUBLIC_AUTH_COOKIE_DOMAIN?: string
  NEXT_PUBLIC_SUPABASE_URL?: string
  /** Publishable or anon key only (project.ts); never printed. */
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string
  NEXT_PUBLIC_BRAND_PROFILE?: string
  NEXT_PUBLIC_BRAND_NAME?: string
  NEXT_PUBLIC_BRAND_ORGANIZATION?: string
  NEXT_PUBLIC_BRAND_LOGO?: string
  NEXT_PUBLIC_BRAND_AUTH_BACKGROUND?: string
}

export const STOCK_ENV: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: process.env.NEXT_PUBLIC_CUSTOMER_ID,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_ACCESS_URL: process.env.NEXT_PUBLIC_ACCESS_URL,
  NEXT_PUBLIC_STOCK_URL: process.env.NEXT_PUBLIC_STOCK_URL,
  NEXT_PUBLIC_AUTH_COOKIE_MODE: process.env.NEXT_PUBLIC_AUTH_COOKIE_MODE,
  NEXT_PUBLIC_AUTH_COOKIE_DOMAIN: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  NEXT_PUBLIC_BRAND_PROFILE: process.env.NEXT_PUBLIC_BRAND_PROFILE,
  NEXT_PUBLIC_BRAND_NAME: process.env.NEXT_PUBLIC_BRAND_NAME,
  NEXT_PUBLIC_BRAND_ORGANIZATION: process.env.NEXT_PUBLIC_BRAND_ORGANIZATION,
  NEXT_PUBLIC_BRAND_LOGO: process.env.NEXT_PUBLIC_BRAND_LOGO,
  NEXT_PUBLIC_BRAND_AUTH_BACKGROUND: process.env.NEXT_PUBLIC_BRAND_AUTH_BACKGROUND,
}

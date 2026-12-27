// This build's installation and branding, for the whole app (server and
// client code). Resolved when the module loads: invalid settings fail the
// build in next.config.ts first, and fail here again if a module is ever
// loaded without it.
import { STOCK_ENV } from './env.ts'
import { resolveStockInstallation } from './installation.ts'
import { resolveBranding } from './branding.ts'

export const installation = resolveStockInstallation(STOCK_ENV)
export const branding = resolveBranding(STOCK_ENV)
export { pageTitle } from './branding.ts'

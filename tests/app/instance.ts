// One test instance of the app: which database it talks to, on which origin
// it runs, which installation it is built as, and whether its database may be
// loaded and reset. Every runner reads it from here (tests/serve.sh through
// cli.ts, the API and isolation tests, Playwright), so the app server and the
// tests always agree on the origin, the cookie names and the label origin.
//
// Two modes:
//
//   disposable  one of this repository's own local stacks, chosen with
//               STOCK_STACK_DIR (default tests/stack). Its loaders
//               (tests/db/run.sh, tests/standalone/env.sh) rebuild it, and the
//               destructive fixture helpers may run (tests/api/fixtures.ts).
//   target      an already provisioned, disposable installation described by
//               STOCK_TEST_TARGET=<target.json> (see target.ts). Its ownership
//               is verified before anything reads or writes it; it is never
//               loaded, reset or reseeded, and the destructive helpers refuse.
//
// Settings (all optional except as noted):
//   STOCK_STACK_DIR        disposable stack (tests/stack, tests/standalone/{legacy,customer-a,customer-b})
//   STOCK_TEST_TARGET      absolute path of a target file; excludes STOCK_STACK_DIR
//   STOCK_TEST_APP_ORIGIN  http://localhost:<port>; default the profile's port
//
// Nothing here reads an application .env file, and every address must be on
// this computer.
import { execFileSync } from 'node:child_process'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui/deployment'
import type { StockEnv } from '../../src/app/lib/deployment/env.ts'
import {
  LEGACY_RHINO_STOCK_ORIGIN,
  resolveStockInstallation,
  type StockInstallation,
} from '../../src/app/lib/deployment/installation.ts'
import { resolveBranding, type Branding } from '../../src/app/lib/deployment/branding.ts'
import { labelUrl } from '../../src/app/lib/pieces/qr.ts'
import { readTarget, verifyTarget, type Target } from './target.ts'

export type InstanceMode = 'disposable' | 'target'

export interface TestInstance {
  /** `<customer>-<port>`: names the build directory. */
  readonly name: string
  readonly mode: InstanceMode
  /** The Supabase CLI workdir of the database. */
  readonly stackDir: string
  readonly appOrigin: string
  readonly port: number
  /** What the app is built with: every NEXT_PUBLIC_* setting it reads. */
  readonly env: Readonly<Record<string, string>>
  readonly supabase: { readonly apiUrl: string; readonly dbUrl: string; readonly anonKey: string }
  readonly installation: StockInstallation
  readonly branding: Branding
  /** The test fixture's users (`<role>@example.test`) and products are present. */
  readonly target?: Target
}

/** Test settings of each installation this repository tests on its own stacks. */
interface Profile {
  customerId: string
  port: number
  /** Access of the same installation (not started by these tests). */
  accessPort?: number
  brand: StockEnv
}

// A: Rhino-compatible products, its own name. B: standalone, neutral brand.
// Rhino: the compatibility mode, printing the same labels as production.
const PROFILES: Record<'rhino' | 'customer-a' | 'customer-b', Profile> = {
  rhino: { customerId: 'rhino', port: 3100, brand: { NEXT_PUBLIC_BRAND_PROFILE: 'rhino' } },
  'customer-a': {
    customerId: 'customer-a',
    port: 3201,
    accessPort: 3301,
    brand: { NEXT_PUBLIC_BRAND_NAME: 'Alfa', NEXT_PUBLIC_BRAND_ORGANIZATION: 'Vidrios Alfa (sintético)' },
  },
  'customer-b': { customerId: 'customer-b', port: 3202, accessPort: 3302, brand: {} },
}

/** This repository's disposable stacks, and the installation each one is. */
export const OWN_STACKS: Record<string, keyof typeof PROFILES> = {
  'tests/stack': 'rhino',
  'tests/standalone/legacy': 'rhino',
  'tests/standalone/customer-a': 'customer-a',
  'tests/standalone/customer-b': 'customer-b',
}

export class TestConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TestConfigError'
  }
}

const LOOPBACK_APP = /^http:\/\/localhost:(\d{4,5})$/

/** `http://localhost:<port>`, the only origin a test app may use. */
export function parseAppOrigin(value: string, name = 'STOCK_TEST_APP_ORIGIN'): { origin: string; port: number } {
  const match = LOOPBACK_APP.exec(value)
  const port = match ? Number(match[1]) : NaN
  if (!match || port < 1024 || port > 65535 || String(port) !== match[1]) {
    throw new TestConfigError(`${name} must be http://localhost:<port> (1024-65535): tests run on this computer only`)
  }
  return { origin: value, port }
}

/** `supabase status` of a local stack: only ever this computer's addresses. */
export function localStatus(workdir: string): { apiUrl: string; dbUrl: string; anonKey: string } {
  let status: string
  try {
    status = execFileSync('supabase', ['status', '--workdir', workdir, '-o', 'env'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    throw new TestConfigError(`the local database of ${workdir} is not running`)
  }
  const value = (name: string) => {
    const found = status.match(new RegExp(`^${name}="(.*)"$`, 'm'))?.[1]
    if (!found) throw new TestConfigError(`supabase status of ${workdir} has no ${name}`)
    return found
  }
  const apiUrl = value('API_URL')
  const dbUrl = value('DB_URL')
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(apiUrl)) throw new TestConfigError('refusing an API URL that is not on 127.0.0.1')
  if (!/^postgresql:\/\/postgres:postgres@127\.0\.0\.1:\d+\/postgres$/.test(dbUrl)) {
    throw new TestConfigError('refusing a database URL that is not on 127.0.0.1')
  }
  return { apiUrl, dbUrl, anonKey: value('ANON_KEY') }
}

function settings(profile: Profile, appOrigin: string, supabase: { apiUrl: string; anonKey: string }): StockEnv {
  const common = {
    NEXT_PUBLIC_SUPABASE_URL: supabase.apiUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: supabase.anonKey,
    ...profile.brand,
  }
  if (profile.customerId === 'rhino') {
    // Rhino's compatibility mode on a local replay: legacy cookies, and the
    // labels production prints. The app runs on localhost; the QR codes keep
    // naming production, which no test opens. The loopback site is what lets a
    // Rhino build use a local project.
    return {
      NEXT_PUBLIC_CUSTOMER_ID: 'rhino',
      NEXT_PUBLIC_AUTH_COOKIE_MODE: 'rhino-legacy',
      NEXT_PUBLIC_SITE_URL: appOrigin,
      NEXT_PUBLIC_STOCK_URL: LEGACY_RHINO_STOCK_ORIGIN,
      ...common,
    }
  }
  return {
    NEXT_PUBLIC_CUSTOMER_ID: profile.customerId,
    NEXT_PUBLIC_SITE_URL: appOrigin,
    NEXT_PUBLIC_STOCK_URL: appOrigin,
    NEXT_PUBLIC_ACCESS_URL: `http://localhost:${profile.accessPort}`,
    NEXT_PUBLIC_AUTH_COOKIE_MODE: 'host-only',
    ...common,
  }
}

function build(
  mode: InstanceMode,
  stackDir: string,
  profile: Profile,
  appOrigin: string,
  supabase: { apiUrl: string; dbUrl: string; anonKey: string },
  target?: Target,
): TestInstance {
  const { port } = parseAppOrigin(appOrigin)
  const env = Object.fromEntries(
    Object.entries(settings(profile, appOrigin, supabase)).filter((entry): entry is [string, string] => !!entry[1])
  )
  // The same validation as the app's next.config.ts.
  const installation = resolveStockInstallation(env)
  const branding = resolveBranding(env)
  return Object.freeze({
    name: `${installation.customerId}-${port}`,
    mode,
    stackDir,
    appOrigin,
    port,
    env: Object.freeze(env),
    supabase: Object.freeze(supabase),
    installation,
    branding,
    ...(target ? { target } : {}),
  })
}

let cached: TestInstance | undefined

/** The instance described by the environment; resolved (and verified) once per process. */
export function testInstance(env: NodeJS.ProcessEnv = process.env): TestInstance {
  if (cached && env === process.env) return cached
  const targetFile = env.STOCK_TEST_TARGET
  let instance: TestInstance
  if (targetFile) {
    if (env.STOCK_STACK_DIR) throw new TestConfigError('set STOCK_TEST_TARGET or STOCK_STACK_DIR, not both')
    if (env.STOCK_TEST_APP_ORIGIN) throw new TestConfigError('a target names its own app origin; unset STOCK_TEST_APP_ORIGIN')
    const target = readTarget(targetFile)
    // Read-only checks of the target's ownership and identity, before any
    // request, sign-in or SQL. Throws on the first missing or mismatched item.
    const supabase = verifyTarget(target)
    const profile: Profile = {
      customerId: target.customerId,
      port: parseAppOrigin(target.appOrigin, 'appOrigin').port,
      accessPort: parseAppOrigin(target.accessOrigin, 'accessOrigin').port,
      brand: target.brand ?? {},
    }
    instance = build('target', target.supabase.workdir, profile, target.appOrigin, supabase, target)
  } else {
    const stackDir = env.STOCK_STACK_DIR ?? 'tests/stack'
    const profileName = OWN_STACKS[stackDir]
    if (!profileName) throw new TestConfigError(`unknown test stack ${stackDir}`)
    const profile = PROFILES[profileName]
    const appOrigin = env.STOCK_TEST_APP_ORIGIN ?? `http://localhost:${profile.port}`
    instance = build('disposable', stackDir, profile, appOrigin, localStatus(stackDir))
  }
  if (env === process.env) cached = instance
  return instance
}

/** The session cookie options the app uses on its own origin. */
export const cookieOptions = (instance: TestInstance) =>
  getAuthCookieOptions(new URL(instance.appOrigin).host, instance.installation.auth)

/** What a label of this instance's installation holds. */
export const testLabelUrl = (instance: TestInstance, pieceId: number) => labelUrl(pieceId, instance.installation)

/** One of this repository's own stacks, whatever the environment selects (the isolation run uses both). */
export const stackInstance = (stackDir: string) =>
  testInstance({ ...process.env, STOCK_STACK_DIR: stackDir, STOCK_TEST_TARGET: undefined, STOCK_TEST_APP_ORIGIN: undefined })

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui/deployment'
import { hostedAnonKey, localAnonKey } from '../../../../tests/app/keys.ts'
import type { StockEnv } from './env.ts'
import { LEGACY_RHINO_STOCK_ORIGIN, resolveStockInstallation } from './installation.ts'

// Synthetic installations, as in the Phase 2 contract: A (Rhino-compatible
// products), B (standalone), and Rhino itself in its compatibility mode.
const REF = 'abcdefghijklmnopqrst'
const supabase = { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:59711', NEXT_PUBLIC_SUPABASE_ANON_KEY: localAnonKey() }
const A: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: 'customer-a',
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3201',
  NEXT_PUBLIC_ACCESS_URL: 'http://localhost:3301',
  NEXT_PUBLIC_STOCK_URL: 'http://localhost:3201',
  ...supabase,
}
const B: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: 'customer-b',
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3202',
  NEXT_PUBLIC_ACCESS_URL: 'http://localhost:3302',
  NEXT_PUBLIC_STOCK_URL: 'http://localhost:3202',
  NEXT_PUBLIC_AUTH_COOKIE_MODE: 'host-only',
  ...supabase,
}
const HOSTED: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: 'customer-a',
  NEXT_PUBLIC_SITE_URL: 'https://stock.apps.customer-a.example',
  NEXT_PUBLIC_ACCESS_URL: 'https://access.apps.customer-a.example',
  NEXT_PUBLIC_STOCK_URL: 'https://stock.apps.customer-a.example',
  NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: hostedAnonKey(REF),
}
const RHINO: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: 'rhino',
  NEXT_PUBLIC_AUTH_COOKIE_MODE: 'rhino-legacy',
  NEXT_PUBLIC_STOCK_URL: 'https://stock.app.rhinoautoglass.mx',
  NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: hostedAnonKey(REF),
}

const refused = (env: StockEnv, variable: string) =>
  assert.throws(() => resolveStockInstallation(env), (error: Error) => {
    assert.match(error.message, new RegExp(`^${variable}: `))
    // Never a URL, domain or key it was given (mode names are not secrets).
    for (const value of Object.values(env)) {
      if (value && value.length > 6 && !['rhino-legacy', 'host-only'].includes(value)) assert.ok(!error.message.includes(value), `${variable} message leaks a value`)
    }
    return true
  })

test('customer A: its own Stock origin for labels and scans, host-only auth', () => {
  const a = resolveStockInstallation(A)
  assert.equal(a.customerId, 'customer-a')
  assert.equal(a.stockOrigin, 'http://localhost:3201')
  assert.equal(a.accessOrigin, 'http://localhost:3301')
  assert.deepEqual(a.scanOrigins, ['http://localhost:3201'])
  assert.equal(a.acceptsLegacyRhinoLabels, false)
  assert.deepEqual(a.auth, {
    customerId: 'customer-a',
    siteOrigin: 'http://localhost:3201',
    appOrigins: ['http://localhost:3301', 'http://localhost:3201'],
    cookieMode: 'host-only',
  })
})

test('A and B never share a session cookie, though both run on localhost', () => {
  const a = resolveStockInstallation(A).auth!
  const b = resolveStockInstallation(B).auth!
  const nameA = getAuthCookieOptions('localhost:3201', a).name
  const nameB = getAuthCookieOptions('localhost:3202', b).name
  assert.ok(nameA && nameB)
  assert.notEqual(nameA, nameB)
  assert.match(nameA, /^sb-customer-a-[0-9a-f]{8}-auth-token$/)
  assert.match(nameB, /^sb-customer-b-[0-9a-f]{8}-auth-token$/)
  // A's cookies are refused on B's host: nothing is written there.
  assert.throws(() => getAuthCookieOptions('localhost:3202', a))
})

test('a Rhino-compatible product source does not make an installation Rhino', () => {
  // Customer A uses Rhino's product interface; only the installation ID decides.
  const a = resolveStockInstallation(A)
  assert.ok(!a.scanOrigins.includes(LEGACY_RHINO_STOCK_ORIGIN))
})

test('Rhino: legacy auth, the printed origin, and its old labels', () => {
  const rhino = resolveStockInstallation(RHINO)
  assert.equal(rhino.auth, undefined)
  assert.equal(rhino.stockOrigin, LEGACY_RHINO_STOCK_ORIGIN)
  assert.deepEqual(rhino.scanOrigins, [LEGACY_RHINO_STOCK_ORIGIN])
  assert.equal(rhino.acceptsLegacyRhinoLabels, true)
  assert.equal(rhino.accessOrigin, undefined)
  // The same cookie options as 0.9.x: the shared zone on zone hosts.
  assert.deepEqual(getAuthCookieOptions('stock.app.rhinoautoglass.mx', rhino.auth), { domain: 'app.rhinoautoglass.mx' })
})

test('Rhino on another Stock origin still accepts its printed labels', () => {
  const moved = resolveStockInstallation({ ...RHINO, ...supabase, NEXT_PUBLIC_STOCK_URL: 'http://localhost:3100' })
  assert.deepEqual(moved.scanOrigins, ['http://localhost:3100', LEGACY_RHINO_STOCK_ORIGIN])
})

test('Rhino on this computer: a loopback site, a loopback project, production labels', () => {
  const local = { ...RHINO, ...supabase, NEXT_PUBLIC_SITE_URL: 'http://localhost:3100' }
  const rhino = resolveStockInstallation(local)
  assert.equal(rhino.auth, undefined)
  assert.equal(rhino.stockOrigin, LEGACY_RHINO_STOCK_ORIGIN)
  // Without the loopback site this is a production build on a local project.
  refused({ ...local, NEXT_PUBLIC_SITE_URL: undefined }, 'NEXT_PUBLIC_SUPABASE_URL')
  refused({ ...RHINO, NEXT_PUBLIC_SITE_URL: 'http://localhost:3100' }, 'NEXT_PUBLIC_SUPABASE_URL')
})

test('hosted HTTPS installation', () => {
  const hosted = resolveStockInstallation(HOSTED)
  assert.equal(hosted.stockOrigin, 'https://stock.apps.customer-a.example')
  assert.equal(getAuthCookieOptions('stock.apps.customer-a.example', hosted.auth).secure, true)
})

test('nothing is assumed: missing settings fail', () => {
  refused({}, 'NEXT_PUBLIC_CUSTOMER_ID')
  refused({ ...A, NEXT_PUBLIC_CUSTOMER_ID: '' }, 'NEXT_PUBLIC_CUSTOMER_ID')
  refused({ ...A, NEXT_PUBLIC_STOCK_URL: undefined, NEXT_PUBLIC_SITE_URL: 'http://localhost:3301' }, 'NEXT_PUBLIC_STOCK_URL')
  refused({ ...A, NEXT_PUBLIC_ACCESS_URL: undefined }, 'NEXT_PUBLIC_ACCESS_URL')
  refused({ ...A, NEXT_PUBLIC_SUPABASE_URL: undefined }, 'NEXT_PUBLIC_SUPABASE_URL')
  refused({ ...A, NEXT_PUBLIC_SUPABASE_ANON_KEY: '' }, 'NEXT_PUBLIC_SUPABASE_ANON_KEY')
  refused({ ...RHINO, NEXT_PUBLIC_STOCK_URL: undefined }, 'NEXT_PUBLIC_STOCK_URL')
})

test('the Stock app must be the Stock site', () => {
  refused({ ...A, NEXT_PUBLIC_SITE_URL: 'http://localhost:3301' }, 'NEXT_PUBLIC_SITE_URL')
  refused({ ...RHINO, NEXT_PUBLIC_SITE_URL: 'https://app.rhinoautoglass.mx' }, 'NEXT_PUBLIC_SITE_URL')
  refused({ ...RHINO, NEXT_PUBLIC_ACCESS_URL: 'https://stock.app.rhinoautoglass.mx' }, 'NEXT_PUBLIC_STOCK_URL')
  refused({ ...RHINO, NEXT_PUBLIC_ACCESS_URL: 'http://localhost:3301' }, 'NEXT_PUBLIC_ACCESS_URL')
})

test('origins: no credentials, paths, queries, fragments or plain http', () => {
  for (const bad of [
    'http://user:pw@localhost:3201',
    'http://localhost:3201/stock',
    'http://localhost:3201?x=1',
    'http://localhost:3201#x',
    'http://127.0.0.1:3201',
    'http://stock.apps.customer-a.example',
    'https://stock.apps.customer-a.example:443',
    'ftp://stock.apps.customer-a.example',
    'stock.apps.customer-a.example',
  ]) {
    assert.throws(() => resolveStockInstallation({ ...A, NEXT_PUBLIC_STOCK_URL: bad, NEXT_PUBLIC_SITE_URL: bad }), bad)
  }
})

test('only Rhino may use the Rhino domain or its legacy labels', () => {
  const stolen = 'https://stock.app.rhinoautoglass.mx'
  assert.throws(() => resolveStockInstallation({ ...HOSTED, NEXT_PUBLIC_STOCK_URL: stolen, NEXT_PUBLIC_SITE_URL: stolen }))
  refused({ ...RHINO, NEXT_PUBLIC_CUSTOMER_ID: 'customer-a' }, 'NEXT_PUBLIC_AUTH_COOKIE_MODE')
})

test('a local Supabase never backs an https build', () => {
  refused({ ...HOSTED, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }, 'NEXT_PUBLIC_SUPABASE_URL')
})

test('shared cookies only on a dedicated domain of this customer', () => {
  const shared = { ...HOSTED, NEXT_PUBLIC_AUTH_COOKIE_MODE: 'shared', NEXT_PUBLIC_AUTH_COOKIE_DOMAIN: 'apps.customer-a.example' }
  assert.equal(resolveStockInstallation(shared).auth?.cookieDomain, 'apps.customer-a.example')
  refused({ ...shared, NEXT_PUBLIC_AUTH_COOKIE_DOMAIN: 'customer-a.example' }, 'NEXT_PUBLIC_AUTH_COOKIE_DOMAIN')
  refused({ ...shared, NEXT_PUBLIC_AUTH_COOKIE_DOMAIN: 'vercel.app' }, 'NEXT_PUBLIC_AUTH_COOKIE_DOMAIN')
  refused({ ...shared, NEXT_PUBLIC_AUTH_COOKIE_DOMAIN: 'app.rhinoautoglass.mx' }, 'NEXT_PUBLIC_AUTH_COOKIE_DOMAIN')
  refused({ ...A, NEXT_PUBLIC_AUTH_COOKIE_DOMAIN: 'customer-a.localhost' }, 'NEXT_PUBLIC_AUTH_COOKIE_DOMAIN')
})

test('the result cannot be changed afterwards', () => {
  const a = resolveStockInstallation(A)
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.scanOrigins))
})

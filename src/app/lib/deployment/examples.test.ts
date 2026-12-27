// The configuration examples in docs/deployment/ resolve to the installation
// they describe, with placeholders filled with synthetic values.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui/deployment'
import { hostedAnonKey, localAnonKey } from '../../../../tests/app/keys.ts'
import { resolveBranding } from './branding.ts'
import { LEGACY_RHINO_STOCK_ORIGIN, resolveStockInstallation } from './installation.ts'

const REF = 'abcdefghijklmnopqrst'
function example(name: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const line of readFileSync(new URL(`../../../../docs/deployment/${name}.env.example`, import.meta.url), 'utf8').split('\n')) {
    const match = /^(NEXT_PUBLIC_[A-Z_]+)=(.*)$/.exec(line)
    if (!match) continue
    env[match[1]] = match[2]
      .replace('https://<rhino-project-ref>.supabase.co', `https://${REF}.supabase.co`)
      .replace("https://<this customer's project ref>.supabase.co", `https://${REF}.supabase.co`)
  }
  assert.match(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, /^<.*>$/, `${name}: the key is a placeholder`)
  env.NEXT_PUBLIC_SUPABASE_ANON_KEY = env.NEXT_PUBLIC_SUPABASE_URL.startsWith('https:') ? hostedAnonKey(REF) : localAnonKey()
  return env
}

test('every example names no secret and no service role key', () => {
  for (const name of ['rhino', 'customer-a', 'customer-b', 'hosted-customer']) {
    const text = readFileSync(new URL(`../../../../docs/deployment/${name}.env.example`, import.meta.url), 'utf8')
    assert.doesNotMatch(text, /^SUPABASE_SERVICE_ROLE_KEY=/m, name)
    assert.doesNotMatch(text, /eyJ[A-Za-z0-9_-]{10,}/, `${name} holds no JWT`)
  }
})

test('rhino.env.example: the compatibility mode, production labels and name', () => {
  const env = example('rhino')
  const installation = resolveStockInstallation(env)
  assert.equal(installation.auth, undefined, 'rhino-legacy: the 0.9 behaviour')
  assert.equal(installation.stockOrigin, LEGACY_RHINO_STOCK_ORIGIN)
  assert.equal(installation.acceptsLegacyRhinoLabels, true)
  assert.equal(resolveBranding(env).productName, 'Rhino Stock')
  assert.deepEqual(getAuthCookieOptions('stock.app.rhinoautoglass.mx', installation.auth), { domain: 'app.rhinoautoglass.mx' })
})

test('customer-a.env.example and customer-b.env.example: the local test profiles', () => {
  const a = resolveStockInstallation(example('customer-a'))
  const b = resolveStockInstallation(example('customer-b'))
  assert.deepEqual([a.customerId, a.stockOrigin, a.accessOrigin], ['customer-a', 'http://localhost:3201', 'http://localhost:3301'])
  assert.deepEqual([b.customerId, b.stockOrigin, b.accessOrigin], ['customer-b', 'http://localhost:3202', 'http://localhost:3302'])
  assert.equal(a.acceptsLegacyRhinoLabels, false)
  assert.equal(resolveBranding(example('customer-a')).productName, 'Alfa Stock')
  assert.equal(resolveBranding(example('customer-b')).productName, 'Stock')
})

test('hosted-customer.env.example: https, host-only by default', () => {
  const installation = resolveStockInstallation(example('hosted-customer'))
  assert.equal(installation.stockOrigin, 'https://stock.vidriosnorte.example')
  assert.equal(installation.auth?.cookieMode ?? 'host-only', 'host-only')
  assert.equal(resolveBranding(example('hosted-customer')).productName, 'Vidrios Norte Stock')
})

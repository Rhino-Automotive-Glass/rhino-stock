import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hostedAnonKey, localAnonKey, publishableKey, secretKeyMarker, syntheticJwt } from '../../../../tests/app/keys.ts'
import { resolveBranding } from './branding.ts'
import type { StockEnv } from './env.ts'
import { resolveStockInstallation } from './installation.ts'
import { RHINO_PROJECT_REF } from './project.ts'

// Through resolveStockInstallation, as next.config.ts and the clients use it.
const REF = 'abcdefghijklmnopqrst'
const OTHER = 'zyxwvutsrqponmlkjihg'
const URL_ = 'NEXT_PUBLIC_SUPABASE_URL'
const KEY = 'NEXT_PUBLIC_SUPABASE_ANON_KEY'
const HOSTED: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: 'customer-a',
  NEXT_PUBLIC_SITE_URL: 'https://stock.apps.customer-a.example',
  NEXT_PUBLIC_ACCESS_URL: 'https://access.apps.customer-a.example',
  NEXT_PUBLIC_STOCK_URL: 'https://stock.apps.customer-a.example',
  [URL_]: `https://${REF}.supabase.co`,
  [KEY]: hostedAnonKey(REF),
}
const LOCAL: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: 'customer-a',
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3201',
  NEXT_PUBLIC_ACCESS_URL: 'http://localhost:3301',
  NEXT_PUBLIC_STOCK_URL: 'http://localhost:3201',
  [URL_]: 'http://127.0.0.1:59711',
  [KEY]: localAnonKey(),
}
const RHINO: StockEnv = {
  NEXT_PUBLIC_CUSTOMER_ID: 'rhino',
  NEXT_PUBLIC_AUTH_COOKIE_MODE: 'rhino-legacy',
  NEXT_PUBLIC_STOCK_URL: 'https://stock.app.rhinoautoglass.mx',
  [URL_]: `https://${RHINO_PROJECT_REF}.supabase.co`,
  [KEY]: hostedAnonKey(RHINO_PROJECT_REF),
}
const MODES = { HOSTED, LOCAL, RHINO }

function refused(env: StockEnv, field: string, label: string) {
  assert.throws(() => resolveStockInstallation(env), (error: Error) => {
    assert.ok(error.message.startsWith(`${field}: `), `${label}: ${error.message.slice(0, 60)}`)
    const shown = [error.message, error.stack, JSON.stringify(error), String(error.cause)].join('\n')
    const value = env[field as keyof StockEnv] ?? ''
    for (const part of [value, ...value.split('.')]) {
      if (part.length > 12) assert.ok(!shown.includes(part), `${label}: the error shows the value`)
    }
    return true
  }, label)
}

test('publishable keys and legacy anon keys are accepted, and passed on unchanged', () => {
  for (const [name, env] of Object.entries(MODES)) {
    for (const key of [env[KEY]!, publishableKey()]) {
      const { supabase } = resolveStockInstallation({ ...env, [KEY]: key })
      assert.deepEqual(supabase, { url: env[URL_], key }, name)
    }
  }
  // The CLI's shared demo key (HS256), as tests/stack has.
  resolveStockInstallation({ ...LOCAL, [KEY]: syntheticJwt({ iss: 'supabase-demo', role: 'anon', exp: 1983812996 }) })
})

test('privileged, malformed and missing keys are refused in every mode', () => {
  for (const [mode, env] of Object.entries(MODES)) {
    const ref = mode === 'LOCAL' ? undefined : mode === 'RHINO' ? RHINO_PROJECT_REF : REF
    const good = env[KEY]!
    const [header, claims, signature] = good.split('.')
    const jwt = (extra: Record<string, unknown>) => syntheticJwt({ iss: 'supabase', ...(ref ? { ref } : {}), ...extra })
    const bad: Record<string, string | undefined> = {
      missing: undefined,
      empty: '',
      blank: '   ',
      'secret key': secretKeyMarker(),
      'secret key in capitals': secretKeyMarker().toUpperCase(),
      'secret key after a space': ` ${secretKeyMarker()}`,
      'service role': jwt({ role: 'service_role' }),
      'service role, ES256': syntheticJwt({ ref, role: 'service_role' }, 'ES256'),
      'signed-in user': jwt({ role: 'authenticated' }),
      postgres: jwt({ role: 'postgres' }),
      'no role': jwt({}),
      'role list': jwt({ role: ['anon'] }),
      'leading space': ` ${good}`,
      'trailing space': `${good} `,
      'trailing newline': `${good}\n`,
      quoted: `"${good}"`,
      words: 'not-a-key',
      placeholder: '<anon key>',
      'no signature': `${header}.${claims}`,
      'empty signature': `${header}.${claims}.`,
      'cut signature': `${header}.${claims}.${signature.slice(0, -5)}`,
      'four parts': `${good}.x`,
      'claims not JSON': `${header}.bm90LWpzb24.${signature}`,
      unsigned: `${Buffer.from('{"alg":"none"}').toString('base64url')}.${claims}.${signature}`,
      'publishable prefix only': 'sb_publishable_',
      'cut publishable key': publishableKey().slice(0, -3),
      'padded publishable key': `${publishableKey()} `,
      'unknown sb_ key': publishableKey().replace('publishable', 'other'),
    }
    for (const [label, key] of Object.entries(bad)) refused({ ...env, [KEY]: key }, KEY, `${mode}, ${label}`)
  }
})

test('the message says what is wrong with the key', () => {
  const says = (key: string, text: RegExp) => assert.throws(() => resolveStockInstallation({ ...HOSTED, [KEY]: key }), text)
  says(secretKeyMarker(), /is a secret key.*rotate/)
  says(syntheticJwt({ ref: REF, role: 'service_role' }), /is not the anon key.*rotate/)
  says(`${HOSTED[KEY]} `, /must not contain spaces/)
})

test('a key that names another project than the URL is refused', () => {
  refused({ ...HOSTED, [KEY]: hostedAnonKey(OTHER) }, KEY, 'another hosted project')
  refused({ ...RHINO, [KEY]: hostedAnonKey(OTHER) }, KEY, 'Rhino with another project')
  refused({ ...HOSTED, [KEY]: localAnonKey() }, KEY, 'a local key on a hosted project')
  refused({ ...LOCAL, [KEY]: hostedAnonKey(REF) }, KEY, 'a hosted key on a local project')
  refused({ ...HOSTED, [KEY]: hostedAnonKey('short') }, KEY, 'not a project ref')
})

test('local and hosted never mix, in both directions and in Rhino mode', () => {
  for (const url of ['http://127.0.0.1:59711', 'http://localhost:59711', 'https://127.0.0.1:59711', 'http://[::1]:59711']) {
    refused({ ...HOSTED, [URL_]: url, [KEY]: localAnonKey() }, URL_, `hosted app, ${url}`)
    refused({ ...RHINO, [URL_]: url, [KEY]: localAnonKey() }, URL_, `Rhino, ${url}`)
    resolveStockInstallation({ ...LOCAL, [URL_]: url })
  }
  for (const url of [`https://${REF}.supabase.co`, 'https://auth.customer-a.example']) {
    refused({ ...LOCAL, [URL_]: url, [KEY]: hostedAnonKey(REF) }, URL_, `local app, ${url}`)
  }
})

test('the project URL is an origin and nothing more', () => {
  for (const [mode, env] of Object.entries(MODES)) {
    const base = env[URL_]!
    assert.equal(resolveStockInstallation({ ...env, [URL_]: `${base}/` }).supabase.url, base)
    for (const tail of ['/rest/v1', '?x=1', '/?x=1', '#x', '?', '#', '//', '/.', ' ', '\n', '\\']) {
      refused({ ...env, [URL_]: base + tail }, URL_, `${mode}, ${JSON.stringify(tail)}`)
    }
    for (const url of [undefined, '', 'words', ` ${base}`, base.replace('//', '//user:pass@')]) {
      refused({ ...env, [URL_]: url }, URL_, `${mode}, ${url}`)
    }
  }
  for (const url of [`http://${REF}.supabase.co`, `https://${REF}.supabase.co.`, `https://${REF}.supabase.co:443`,
    'https://supabase.co', 'https://short.supabase.co', `https://db.${REF}.supabase.co`]) {
    refused({ ...HOSTED, [URL_]: url }, URL_, url)
  }
})

test('custom domains: the key must name a hosted project; which one, only a live check can tell', () => {
  const custom = { ...HOSTED, [URL_]: 'https://auth.customer-a.example' }
  assert.equal(resolveStockInstallation(custom).supabase.url, 'https://auth.customer-a.example')
  resolveStockInstallation({ ...custom, [KEY]: publishableKey() })
  refused({ ...custom, [KEY]: localAnonKey() }, KEY, 'a local key')
})

test('Rhino’s shared project is only Rhino’s', () => {
  const rhinoUrl = `https://${RHINO_PROJECT_REF}.supabase.co`
  for (const key of [hostedAnonKey(RHINO_PROJECT_REF), hostedAnonKey(REF), publishableKey()]) {
    refused({ ...HOSTED, [URL_]: rhinoUrl, [KEY]: key }, URL_, 'by URL')
  }
  refused({ ...HOSTED, [URL_]: rhinoUrl.replace('.co', '.in') }, URL_, 'by its other domain')
  refused({ ...HOSTED, [URL_]: 'https://auth.customer-a.example', [KEY]: hostedAnonKey(RHINO_PROJECT_REF) }, KEY, 'behind a custom domain')
  // Rhino's Preview builds use another project of Rhino's.
  resolveStockInstallation({ ...RHINO, [URL_]: `https://${REF}.supabase.co`, [KEY]: hostedAnonKey(REF) })
})

test('a privileged key in any other public setting is refused too, and never shown', () => {
  const service = syntheticJwt({ role: 'service_role', ref: REF })
  for (const name of Object.keys(HOSTED).filter((name) => name !== KEY).concat('NEXT_PUBLIC_BRAND_PROFILE', 'NEXT_PUBLIC_BRAND_NAME')) {
    refused({ ...HOSTED, [name]: secretKeyMarker() }, name, `${name}, secret key`)
    refused({ ...HOSTED, [name]: service }, name, `${name}, service role`)
  }
  refused({ ...HOSTED, NEXT_PUBLIC_BRAND_LOGO: `https://cdn.customer-a.example/x.png?apikey=${service}` }, 'NEXT_PUBLIC_BRAND_LOGO', 'inside a URL')
  assert.throws(() => resolveBranding({ NEXT_PUBLIC_BRAND_PROFILE: 'marker-value' }), (error: Error) => !error.message.includes('marker-value'))
})

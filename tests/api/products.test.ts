import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP, signIn, type Role } from './session.ts'
import { sql } from './fixtures.ts'

// GET /api/inventory/search: answered by this installation's database through
// search_stock_products (Rhino adapter on the Rhino replay and customer A,
// standalone products on customer B). Real requests, no stub.
const search = async (role: Role, query: string) => {
  const as = await signIn(role)
  return as(`/api/inventory/search?${query}`)
}
const codes = async (role: Role, query: string) => {
  const response = await search(role, query)
  assert.equal(response.status, 200, `${role} ${query}`)
  const body = await response.json()
  assert.equal(body.count, body.results.length)
  return body.results.map(({ code }: { code: string }) => code)
}

test('the search answers with active products whose code starts with the text', async () => {
  assert.deepEqual(await codes('editor', 'q=RQ0000&limit=20'), ['RQ00003GT'], 'archived RQ00009GT is not offered')
  assert.deepEqual(await codes('editor', 'q=rs00'), ['RS00170GT'], 'case does not matter')
  assert.deepEqual(await codes('editor', 'q=%20RS00170GT%20'), ['RS00170GT'])
  assert.deepEqual(await codes('editor', 'q=OLD'), [], 'inactive products are not offered')
  assert.deepEqual(await codes('editor', 'q=ZZZ'), [])
})

test('numeric codes keep their zeros, and wildcards are literal', async () => {
  assert.deepEqual(await codes('editor', 'q=000'), ['000123'])
  assert.deepEqual(await codes('editor', 'q=12'), ['123'])
  assert.deepEqual(await codes('editor', 'q=PCT%25'), ['PCT%1'])
  assert.deepEqual(await codes('editor', 'q=%25'), [])
  assert.deepEqual(await codes('editor', 'q=U_D'), [])
})

test('the answer has the shape the search box reads', async () => {
  const response = await search('editor', 'q=RS00170GT')
  assert.deepEqual(await response.json(), {
    results: [{ id: '10000000-0000-4000-8000-000000000003', code: 'RS00170GT', description: 'Parabrisas de prueba', verified: true }],
    count: 1,
    query: 'RS00170GT',
  })
})

test('the limit is clamped to 1..50', async () => {
  assert.equal((await codes('editor', 'q=R&limit=1')).length, 1)
  assert.equal((await codes('editor', 'q=R&limit=0')).length, 1)
  assert.equal((await codes('editor', 'q=R&limit=1000')).length, 2)
})

test('who may search: those who count, adjust or print', async () => {
  for (const role of ['super_admin', 'admin', 'editor', 'quality_assurance'] as const) {
    assert.deepEqual(await codes(role, 'q=RQ0000'), ['RQ00003GT'], role)
  }
  for (const role of ['approver', 'viewer', 'norole'] as const) {
    const response = await search(role, 'q=RQ0000')
    assert.equal(response.status, 403, role)
    assert.equal((await response.json()).error, 'No tienes permiso para realizar esta acción')
  }
  const anonymous = await fetch(`${APP}/api/inventory/search?q=RQ0000`, { redirect: 'manual' })
  // Signed out, the proxy sends pages to /login (307); the route itself answers 401.
  assert.ok([401, 307].includes(anonymous.status), `signed out: ${anonymous.status}`)
  assert.equal(await anonymous.text().then((body) => body.includes('RQ00003GT')), false)
})

test('bad input is refused with a message in Spanish', async () => {
  const cases: [string, string][] = [
    ['', 'Escribe parte del código del producto'],
    ['q=%20%20', 'Escribe parte del código del producto'],
    [`q=${'A'.repeat(65)}`, 'Escribe hasta 64 caracteres'],
    ['q=RQ&limit=abc', 'Límite no válido'],
    ['q=RQ&limit=-1', 'Límite no válido'],
  ]
  for (const [query, error] of cases) {
    const response = await search('editor', query)
    assert.equal(response.status, 400, query)
    assert.deepEqual(await response.json(), { error })
  }
})

test('an installation without a product source says so, instead of asking anyone else', async () => {
  const definition = sql(`SELECT pg_get_functiondef('private.stock_product_search(text,integer)'::regprocedure)`)
  sql(`CREATE OR REPLACE FUNCTION private.stock_product_search(p_query text, p_limit integer)
       RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
       LANGUAGE plpgsql STABLE SET search_path = '' AS $$
       BEGIN
         RAISE EXCEPTION 'Stock product source is not configured' USING ERRCODE = '55000';
       END $$;`)
  try {
    const response = await search('editor', 'q=RQ')
    assert.equal(response.status, 503)
    assert.match((await response.json()).error, /no está configurada en esta instalación/)
  } finally {
    sql(definition.replace(/^CREATE FUNCTION/, 'CREATE OR REPLACE FUNCTION'))
  }
  assert.deepEqual(await codes('editor', 'q=RQ0000'), ['RQ00003GT'])
})

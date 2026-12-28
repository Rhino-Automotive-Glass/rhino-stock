import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explainProductError } from './errors.ts'

// The refusals of docs/platform/phase-3a-handoff.md §4, as supabase-js gives them.
const explain = (code: string, details: unknown = null) =>
  explainProductError({ code, details: details === null ? null : JSON.stringify(details) })
const summary = (code: string, details?: unknown) => {
  const found = explain(code, details)
  return found && [found.status, found.body.code]
}

test('each refusal has its own status and code, not those of PostgREST', () => {
  assert.deepEqual(summary('42501'), [403, 'forbidden'])
  assert.deepEqual(summary('55000', { code: 'unsupported' }), [403, 'unsupported'])
  assert.deepEqual(summary('55000', { code: 'inconsistent' }), [403, 'inconsistent'])
  assert.deepEqual(summary('55000', { code: 'request_reused' }), [409, 'request_reused'])
  assert.deepEqual(summary('22023', { code: 'invalid_request' }), [400, 'invalid_request'])
  assert.deepEqual(summary('P0002', { code: 'not_found' }), [404, 'not_found'])
  assert.deepEqual(summary('PGRST202'), [403, 'unsupported'])
})

test('field errors and the current product travel with the refusal', () => {
  const taken = [{ field: 'sku', code: 'taken', product_id: 'p1', sku: '000777' }]
  assert.deepEqual(explain('23505', { code: 'taken', errors: taken })?.body.errors, taken)
  const invalid = [{ field: 'sku', code: 'required' }, { field: 'active', code: 'required' }]
  assert.deepEqual(explain('22023', { code: 'invalid', errors: invalid })?.body.errors, invalid)
  const current = { id: 'p1', sku: '000777', name: 'Otro' }
  const stale = explain('55000', { code: 'stale_version', current })
  assert.deepEqual([stale?.status, stale?.body.code, stale?.body.current], [409, 'stale_version', current])
})

test('anything else is not a refusal: it may have been saved', () => {
  for (const [code, details] of [
    ['57014', null], ['', null], ['XX000', null],
    ['23505', null], ['23505', { code: 'taken', errors: [] }],
    ['55000', null], ['55000', { code: 'later' }], ['55000', { code: 'stale_version' }],
  ] as const) {
    assert.equal(explain(code, details), null, `${code} ${JSON.stringify(details)}`)
  }
  assert.equal(explainProductError({ code: '55000', details: 'not JSON' }), null)
  assert.equal(explainProductError({}), null)
})

test('a preview that cannot be confirmed: nothing was imported', () => {
  for (const code of ['preview_unavailable', 'preview_mismatch', 'preview_stale']) {
    assert.deepEqual(summary('55000', { code }), [409, code])
    assert.match(explain('55000', { code })!.body.error, /no se importó nada/i)
  }
})

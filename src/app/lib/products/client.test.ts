import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProductErrorCode } from '../../../types/products.ts'
import { postJson, sendFile, type Saved } from '../pieces/client.ts'
import { readProblem } from './client.ts'
import { refusal } from './errors.ts'

const send = (response: () => Promise<Response>) => postJson('/api/products', {}, response)
const problem = async (saved: Promise<Saved<unknown>>) => {
  const result = await saved
  assert.equal(result.ok, false)
  return readProblem(result as Extract<Saved<unknown>, { ok: false }>)
}
const answered = (code: ProductErrorCode, more = {}) => {
  const { status, body } = refusal(code, more)
  return problem(send(async () => Response.json(body, { status })))
}

test('an answer that never came, or a server error, is retried', async () => {
  assert.equal((await problem(send(async () => { throw new TypeError('Failed to fetch') }))).kind, 'retry')
  assert.equal((await answered('failed')).kind, 'retry')
  assert.equal((await answered('unavailable')).kind, 'retry')
})

test('without the session or the permission, the screen locks', async () => {
  for (const code of ['signed_out', 'session_changed', 'forbidden', 'unsupported', 'inconsistent'] as const) {
    assert.equal((await answered(code)).kind, 'locked', code)
  }
  const signInPage = async () => new Response('<!DOCTYPE html>', { headers: { 'content-type': 'text/html' } })
  assert.equal((await problem(send(signInPage))).kind, 'locked')
})

test('refusals of the product stay on the form', async () => {
  const errors = [{ field: 'sku', code: 'taken', sku: '000777' }]
  assert.deepEqual(await answered('taken', { errors }), { kind: 'fields', message: refusal('taken').body.error, errors })
  const current = { id: 'p1' }
  assert.deepEqual(await answered('stale_version', { current }), { kind: 'stale', message: refusal('stale_version').body.error, current })
  for (const code of ['not_found', 'request_reused', 'invalid_request', 'cross_origin'] as const) {
    assert.equal((await answered(code)).kind, 'refused', code)
  }
})

test('a preview that cannot be confirmed is reviewed again, and a bad file is not retried', async () => {
  for (const code of ['preview_unavailable', 'preview_mismatch', 'preview_stale'] as const) {
    assert.equal((await answered(code)).kind, 'review', code)
  }
  assert.equal((await answered('invalid_file')).kind, 'refused')
})

test('a file goes as it is, and stops when it is cancelled', async () => {
  const file = new Uint8Array([1, 2, 3]).buffer
  let sent: RequestInit | undefined
  const answers = async (_url: unknown, init?: RequestInit) => {
    sent = init
    return Response.json({ valid: true })
  }
  assert.deepEqual(await sendFile('/x', file, new AbortController().signal, answers as typeof fetch), { ok: true, value: { valid: true } })
  assert.equal(sent?.body, file)
  assert.equal(new Headers(sent?.headers).get('content-type'), 'application/octet-stream')

  const cancel = new AbortController()
  const hangs = (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))
  const waiting = sendFile('/x', file, cancel.signal, hangs as typeof fetch)
  cancel.abort()
  assert.equal((await waiting).ok, false)
})

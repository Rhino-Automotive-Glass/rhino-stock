import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { ProductErrorCode } from '../../../../types/products.ts'
import { postJson } from '../../pieces/client.ts'
import { refusal } from '../errors.ts'
import { afterAnswer, denyPending, readPending, tabStorage, writePending } from './pending.ts'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const pending = { userId: A, requestId: A, previewId: B, digest: 'd' }

function store(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

it('keeps a confirmation without an answer, for the person who sent it', () => {
  const kept = store()
  assert.equal(readPending(kept, A), null)
  writePending(kept, pending)
  assert.deepEqual(readPending(kept, A), pending)
  assert.equal(readPending(kept, B), null)
  assert.equal(kept.data.size, 0, 'another person: forgotten')
  writePending(kept, pending)
  writePending(kept, null)
  assert.equal(kept.data.size, 0)
})

it('ignores what it did not write, and a browser that refuses to store', () => {
  for (const text of ['', '{', 'null', '[]', JSON.stringify({ ...pending, requestId: 'x' }), JSON.stringify({ ...pending, digest: 1 })]) {
    assert.equal(readPending(store({ 'stock-import-pending': text }), A), null)
  }
  const refuse = () => { throw new Error('SecurityError') }
  const closed = { getItem: refuse, setItem: refuse, removeItem: refuse }
  assert.equal(readPending(closed, A), null)
  writePending(closed, pending)
})

it('remembers that the person was refused, and only of their own', () => {
  const kept = store()
  denyPending(kept, A)
  assert.equal(kept.data.size, 0, 'nothing to remember')
  writePending(kept, pending)
  denyPending(kept, A)
  assert.deepEqual(readPending(kept, A), { ...pending, isDenied: true })
  denyPending(kept, B)
  assert.equal(kept.data.size, 0, 'another person: forgotten')
  assert.equal(tabStorage(), null, 'where there is no browser')
})

// What each answer leaves pending: 'kept' may be sent again, 'denied' only asked about.
const left = async (isFirst: boolean, response: () => Response | Promise<Response>) => {
  const next = afterAnswer(pending, isFirst, await postJson('/x', {}, (async () => response()) as typeof fetch))
  if (next) assert.deepEqual({ ...next, isDenied: undefined }, { ...pending, isDenied: undefined }, 'the same request')
  return next === null ? 'nothing' : next.isDenied ? 'denied' : 'kept'
}
const refused = (code: ProductErrorCode) => () => {
  const { status, body } = refusal(code)
  return Response.json(body, { status })
}
const redirected = () => Object.defineProperty(new Response('<html>'), 'redirected', { value: true })

it('a refusal of the only delivery leaves nothing; after one without an answer it does not settle that one', async () => {
  const cases: [string, () => Response, first: string, later: string][] = [
    ['done', () => Response.json({ result: 'applied' }), 'nothing', 'nothing'],
    ['the sign-in page', redirected, 'nothing', 'denied'],
    // Not the sign-in page, and not this app: it proves nothing, and nothing is sent again.
    ['some page', () => new Response('<html>'), 'denied', 'denied'],
    ['something in between', () => new Response('<html>', { status: 403 }), 'kept', 'kept'],
    ['something in between, in JSON', () => Response.json({ message: 'blocked' }, { status: 429 }), 'kept', 'kept'],
  ]
  for (const code of ['signed_out', 'session_changed', 'forbidden', 'unsupported', 'inconsistent', 'cross_origin', 'invalid_request'] as const) {
    cases.push([code, refused(code), 'nothing', 'denied'])
  }
  // The database looked for the first answer before giving these.
  for (const code of ['preview_unavailable', 'preview_mismatch', 'preview_stale', 'request_reused'] as const) {
    cases.push([code, refused(code), 'nothing', 'nothing'])
  }
  for (const code of ['failed', 'unavailable'] as const) cases.push([code, refused(code), 'kept', 'kept'])
  for (const [name, answer, first, later] of cases) {
    assert.deepEqual([await left(true, answer), await left(false, answer)], [first, later], name)
  }
  const lost = () => { throw new TypeError('Failed to fetch') }
  assert.deepEqual([await left(true, lost), await left(false, lost)], ['kept', 'kept'])
})

it('once refused, no later loss makes it a request to send again', async () => {
  const denied = { ...pending, isDenied: true as const }
  const lost = await postJson('/x', {}, async () => { throw new TypeError('Failed to fetch') })
  assert.deepEqual(afterAnswer(denied, false, lost), denied)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseProductSearch, toProductResults } from './product-search.ts'

const parse = (query: string) => parseProductSearch(new URLSearchParams(query))

test('the search text is trimmed, required and at most 64 characters', () => {
  assert.deepEqual(parse('q=%20RS0%20'), { query: 'RS0', limit: 20 })
  assert.deepEqual(parse('q=000123'), { query: '000123', limit: 20 }, 'numeric codes keep their zeros')
  assert.ok('error' in parse(''))
  assert.ok('error' in parse('q=%20%20'))
  assert.ok('error' in parse(`q=${'A'.repeat(65)}`))
  assert.deepEqual(parse(`q=${'A'.repeat(64)}`), { query: 'A'.repeat(64), limit: 20 })
})

test('the limit is clamped to 1..50, and nonsense is refused', () => {
  assert.equal((parse('q=a&limit=5') as { limit: number }).limit, 5)
  assert.equal((parse('q=a&limit=0') as { limit: number }).limit, 1)
  assert.equal((parse('q=a&limit=1000') as { limit: number }).limit, 50)
  assert.ok('error' in parse('q=a&limit=-1'))
  assert.ok('error' in parse('q=a&limit=abc'))
  assert.ok('error' in parse('q=a&limit=99999'))
})

test('results keep codes as text and default the rest', () => {
  assert.deepEqual(
    toProductResults([{ id: 'u1', code: '000123', description: null, verified: null, extra: 1 }]),
    [{ id: 'u1', code: '000123', description: '', verified: false }]
  )
  assert.deepEqual(toProductResults(null), [])
})

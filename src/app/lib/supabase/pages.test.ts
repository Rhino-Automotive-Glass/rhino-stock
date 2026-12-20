import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PostgrestError } from '@supabase/supabase-js'
import { allPages } from './pages.ts'

test('a full page advances from its last ID, including a final empty page', async () => {
  const result = await allPages<number>(async (last, offset, size) => {
    if (!offset) return { data: Array.from({ length: size }, (_, i) => i + 51), error: null }
    assert.equal(offset, size)
    assert.equal(last, size + 50)
    return { data: [], error: null }
  })
  assert.equal(result.data?.length, 1000)
})

test('a failed second page discards the partial list', async () => {
  const error = new PostgrestError({ code: 'TEST', message: 'unavailable', hint: '', details: '' })
  const result = await allPages<number>(async (_, offset, size) => offset
    ? { data: null, error }
    : { data: Array<number>(size).fill(1), error: null })
  assert.deepEqual(result, { data: null, error })
})

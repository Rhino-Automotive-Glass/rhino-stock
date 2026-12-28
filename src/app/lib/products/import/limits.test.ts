import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readUpload } from './limits.ts'

/** A sender that counts what was taken from it. */
function sender(chunks: number[], end = true) {
  const state = { sent: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = chunks.shift()
      if (size === undefined) {
        if (end) controller.close()
        return end ? undefined : new Promise(() => {})
      }
      state.sent += size
      controller.enqueue(new Uint8Array(size).fill(65))
    },
    cancel() {
      state.cancelled = true
    },
  }, { highWaterMark: 0 })
  return { body, state }
}

describe('readUpload', () => {
  it('takes a file of exactly the limit, in pieces', async () => {
    const { body } = sender([60, 40])
    assert.equal((await readUpload(body, null, 100)).byteLength, 100)
    assert.equal((await readUpload(sender([100]).body, '100', 100)).byteLength, 100)
  })

  it('refuses one byte more before reading, when the browser says the size', async () => {
    const { body, state } = sender([101])
    await assert.rejects(readUpload(body, '101', 100), { code: 'too_large' })
    assert.deepEqual(state, { sent: 0, cancelled: true })
  })

  it('stops at the first byte too many when the size is missing or a lie', async () => {
    for (const declared of [null, '5', 'x']) {
      const { body, state } = sender([60, 41, 1000, 1000])
      await assert.rejects(readUpload(body, declared, 100), { code: 'too_large' })
      assert.deepEqual(state, { sent: 101, cancelled: true })
    }
  })

  it('refuses nothing at all', async () => {
    await assert.rejects(readUpload(null, null, 100), { code: 'empty_file' })
    await assert.rejects(readUpload(sender([]).body, null, 100), { code: 'empty_file' })
  })

  it('does not wait for a sender that stops', async () => {
    const { body } = sender([10], false)
    await assert.rejects(readUpload(body, null, 100, 20), { code: 'too_slow' })
  })
})

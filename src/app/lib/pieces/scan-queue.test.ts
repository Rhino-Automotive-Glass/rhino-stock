import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { ScanInResponse } from '@/types/pieces'
import type { Saved } from './client.ts'
import { createScanQueue, type QueuedScan } from './scan-queue.ts'

const added: Saved<ScanInResponse> = { ok: true, value: { result: 'added', piece: null, last: null } }
const offline: Saved<ScanInResponse> = { ok: false, retry: true, message: 'Sin conexión' }
const refused: Saved<ScanInResponse> = { ok: false, retry: false, message: 'No tienes permiso' }

/** Lets the promises of a fake save settle. */
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

function setUp(t: TestContext, answers: Saved<ScanInResponse>[]) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saves: QueuedScan[] = []
  let scans: QueuedScan[] = []
  const queue = createScanQueue(
    async (scan) => { saves.push({ ...scan }); return answers.shift() ?? added },
    (latest) => { scans = latest }
  )
  return { queue, saves, list: () => scans }
}

test('a scan is saved at once', async (t) => {
  const { queue, saves, list } = setUp(t, [added])
  queue.add(7, 'A14')
  assert.equal(list()[0].state, 'saving')
  assert.equal(queue.unsaved(), 1)
  await settle()
  assert.equal(saves.length, 1)
  assert.deepEqual([list()[0].state, list()[0].response?.result], ['done', 'added'])
  assert.equal(queue.unsaved(), 0)
})

test('without connection it retries by itself, always as the same scan', async (t) => {
  const { queue, saves, list } = setUp(t, [offline, offline, offline, offline, added])
  queue.add(7, 'A14')
  for (const [index, delay] of [2000, 5000, 10_000, 10_000].entries()) {
    await settle()
    assert.deepEqual([list()[0].state, list()[0].message], ['retrying', 'Sin conexión'])
    t.mock.timers.tick(delay - 1)
    await settle()
    assert.equal(saves.length, index + 1, `not before ${delay}`)
    t.mock.timers.tick(1)
    await settle()
    assert.equal(saves.length, index + 2, `after ${delay}`)
  }
  assert.equal(list()[0].state, 'done')
  assert.equal(list()[0].message, undefined)
  assert.equal(new Set(saves.map(({ scanId }) => scanId)).size, 1)
})

test('a retry goes to the rack that was chosen when it was scanned', async (t) => {
  const { queue, saves } = setUp(t, [offline])
  queue.add(7, 'A14')
  await settle()
  queue.add(8, 'B35')
  await settle()
  t.mock.timers.tick(2000)
  await settle()
  assert.deepEqual(saves.map(({ pieceId, rack }) => `${pieceId} ${rack}`), ['7 A14', '8 B35', '7 A14'])
})

test('a refusal waits for the person, who can send the same scan again', async (t) => {
  const { queue, saves, list } = setUp(t, [refused, added])
  queue.add(7, 'A14', 'move')
  await settle()
  assert.deepEqual([list()[0].state, list()[0].message], ['failed', 'No tienes permiso'])
  assert.equal(queue.unsaved(), 1)
  t.mock.timers.tick(60_000)
  await settle()
  assert.equal(saves.length, 1)

  queue.retry(list()[0].scanId)
  await settle()
  assert.equal(list()[0].state, 'done')
  assert.equal(saves[1].scanId, saves[0].scanId)
  assert.equal(saves[1].confirm, 'move')
})

test('retrying now does not also leave the old timer running', async (t) => {
  const { queue, saves, list } = setUp(t, [offline, added])
  queue.add(7, 'A14')
  await settle()
  queue.retry(list()[0].scanId)
  await settle()
  t.mock.timers.tick(60_000)
  await settle()
  assert.equal(saves.length, 2)
  queue.retry(list()[0].scanId)
  await settle()
  assert.equal(saves.length, 2, 'a saved scan is not sent again')
})

test('newest first, and scanning again later is a new scan', async (t) => {
  const { queue, list } = setUp(t, [])
  for (const piece of [7, 7, 8]) {
    queue.add(piece, 'A14')
    await settle()
  }
  assert.deepEqual(list().map(({ pieceId }) => pieceId), [8, 7, 7])
  assert.equal(new Set(list().map(({ scanId }) => scanId)).size, 3)
})

test('scanning a piece that is still waiting sends that scan, not a second one', async (t) => {
  const { queue, saves, list } = setUp(t, [offline, added])
  queue.add(7, 'A14')
  queue.add(7, 'A14')
  await settle()
  assert.equal(saves.length, 1)
  queue.add(7, 'A14')
  await settle()
  assert.equal(list().length, 1)
  assert.deepEqual([saves.length, saves[1].scanId === saves[0].scanId, list()[0].state], [2, true, 'done'])
})

test('scans kept from before are sent again as the same scan, without the old confirmation', async (t) => {
  const { queue, saves, list } = setUp(t, [])
  const kept = { pieceId: 7, rack: 'A14', state: 'failed', message: 'Tu sesión terminó' } as const
  queue.restore([{ ...kept, scanId: 'second', confirm: 'move' }, { ...kept, scanId: 'first', pieceId: 8 }])
  assert.deepEqual(list().map(({ scanId, state }) => [scanId, state]), [['second', 'saving'], ['first', 'saving']])
  await settle()
  // "Mover" was about where the piece was then. It may be somewhere else now.
  assert.deepEqual(saves.map(({ scanId, confirm }) => [scanId, confirm]), [['second', undefined], ['first', undefined]])
  assert.deepEqual(list().map(({ state }) => state), ['done', 'done'])
})

test('a closed alert stays closed', async (t) => {
  const { queue, list } = setUp(t, [])
  queue.add(7, 'A14')
  queue.add(8, 'A14')
  await settle()
  queue.closeAlert(list()[1].scanId)
  assert.deepEqual(list().map(({ isAlertClosed }) => isAlertClosed === true), [false, true])
})

test('a stopped queue sends nothing more', async (t) => {
  const { queue, saves } = setUp(t, [offline, offline])
  queue.add(7, 'A14')
  await settle()
  queue.add(8, 'A14')
  queue.stop()
  await settle()
  t.mock.timers.tick(60_000)
  await settle()
  assert.equal(saves.length, 2)
})

test('a refusal that is an answer about the scan is finished, not left as unsaved', async (t) => {
  const body = { error: 'Ese rack ya no está en la lista', result: 'unknown_rack', piece: null, last: null }
  const { queue, list } = setUp(t, [{ ok: false, retry: false, message: body.error, body }])
  queue.add(7, 'A14')
  await settle()
  assert.deepEqual([list()[0].state, list()[0].response?.result], ['done', 'unknown_rack'])
  assert.equal(queue.unsaved(), 0)
})

test('the same queue keeps the answers of pick-ups', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  type PickUp = { pieces: { id: number; result: string }[] }
  let scans: QueuedScan<PickUp>[] = []
  const queue = createScanQueue<PickUp>(
    async (scan) => ({ ok: true, value: { pieces: [{ id: scan.pieceId, result: 'picked_up' }] } }),
    (latest) => { scans = latest }
  )
  queue.add(7, 'mano')
  await settle()
  assert.equal(scans[0].state, 'done')
  assert.equal(scans[0].response?.pieces[0].result, 'picked_up')
})

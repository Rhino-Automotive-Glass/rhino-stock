import type { ScanInResponse } from '@/types/pieces'
import type { Saved } from './client.ts'

export type ScanConfirm = 'move' | 'return'

export interface QueuedScan {
  /** Sent with every attempt, so the server can tell a retry from a new scan. */
  scanId: string
  pieceId: number
  /** The rack chosen when it was scanned, whatever is chosen now. */
  rack: string
  confirm?: ScanConfirm
  state: 'saving' | 'retrying' | 'done' | 'failed'
  response?: ScanInResponse
  message?: string
}

/**
 * Saves scans one request each, and keeps trying while there is no connection.
 * `onChange` gets the whole list, newest first, after every change. A scan is
 * `done` only when the server answered.
 */
export function createScanQueue(
  save: (scan: QueuedScan) => Promise<Saved<ScanInResponse>>,
  onChange: (scans: QueuedScan[]) => void,
  delaysMs = [2000, 5000, 10_000]
) {
  let scans: QueuedScan[] = []
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  function update(scanId: string, changes: Partial<QueuedScan>) {
    scans = scans.map((scan) => (scan.scanId === scanId ? { ...scan, ...changes } : scan))
    onChange(scans)
  }

  async function send(scan: QueuedScan, attempt: number) {
    update(scan.scanId, { state: 'saving' })
    const saved = await save(scan)

    if (saved.ok) {
      update(scan.scanId, { state: 'done', response: saved.value, message: undefined })
    } else if (saved.retry) {
      update(scan.scanId, { state: 'retrying', message: saved.message })
      const delay = delaysMs[Math.min(attempt, delaysMs.length - 1)]
      timers.set(scan.scanId, setTimeout(() => send(scan, attempt + 1), delay))
    } else {
      update(scan.scanId, { state: 'failed', message: saved.message })
    }
  }

  function retry(scanId: string) {
    const scan = scans.find((candidate) => candidate.scanId === scanId)
    if (!scan || scan.state === 'saving' || scan.state === 'done') return
    clearTimeout(timers.get(scanId))
    void send(scan, 0)
  }

  return {
    add(pieceId: number, rack: string, confirm?: ScanConfirm) {
      // Scanned again because the first one is still waiting for a connection.
      const waiting = scans.find(
        (scan) => scan.state !== 'done' && scan.pieceId === pieceId && scan.rack === rack && scan.confirm === confirm
      )
      if (waiting) return retry(waiting.scanId)

      const scan: QueuedScan = { scanId: crypto.randomUUID(), pieceId, rack, confirm, state: 'saving' }
      scans = [scan, ...scans]
      void send(scan, 0)
    },
    retry,
    unsaved: () => scans.filter(({ state }) => state !== 'done').length,
  }
}

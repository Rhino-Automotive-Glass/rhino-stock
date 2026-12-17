import type { ScanInResponse } from '@/types/pieces'
import type { Saved } from './client.ts'

export type ScanConfirm = 'move' | 'return'

/** `R`: what the server answers; a scan into a rack by default. */
export interface QueuedScan<R = ScanInResponse> {
  /** Sent with every attempt, so the server can tell a retry from a new scan. */
  scanId: string
  pieceId: number
  /** The rack chosen when it was scanned, whatever is chosen now; 'mano' for a pick-up. */
  rack: string
  confirm?: ScanConfirm
  state: 'saving' | 'retrying' | 'done' | 'failed'
  response?: R
  message?: string
  /** The person read the alert and closed it. */
  isAlertClosed?: boolean
}

/**
 * Saves scans one request each, and keeps trying while there is no connection.
 * `onChange` gets the whole list, newest first, after every change. A scan is
 * `done` only when the server answered.
 */
export function createScanQueue<R = ScanInResponse>(
  save: (scan: QueuedScan<R>) => Promise<Saved<R>>,
  onChange: (scans: QueuedScan<R>[]) => void,
  delaysMs = [2000, 5000, 10_000]
) {
  let scans: QueuedScan<R>[] = []
  let isStopped = false
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  function update(scanId: string, changes: Partial<QueuedScan<R>>) {
    scans = scans.map((scan) => (scan.scanId === scanId ? { ...scan, ...changes } : scan))
    onChange(scans)
  }

  async function send(scan: QueuedScan<R>, attempt: number) {
    update(scan.scanId, { state: 'saving' })
    const saved = await save(scan)

    if (saved.ok) {
      update(scan.scanId, { state: 'done', response: saved.value, message: undefined })
    } else if (saved.retry) {
      update(scan.scanId, { state: 'retrying', message: saved.message })
      if (isStopped) return
      const delay = delaysMs[Math.min(attempt, delaysMs.length - 1)]
      timers.set(scan.scanId, setTimeout(() => send(scan, attempt + 1), delay))
    } else if ((saved.body as { result?: unknown } | undefined)?.result) {
      // Refused for good, with the reason: trying again would not help.
      update(scan.scanId, { state: 'done', response: saved.body as R, message: undefined })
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

      const scan: QueuedScan<R> = { scanId: crypto.randomUUID(), pieceId, rack, confirm, state: 'saving' }
      scans = [scan, ...scans]
      void send(scan, 0)
    },
    retry,
    /**
     * Scans that were not saved when the page was left, newest first. They are
     * sent again as the same scans, but a "move" or "return" is asked again: it
     * was about where the piece was then.
     */
    restore(kept: QueuedScan<R>[]) {
      scans = [...scans, ...kept.map((scan) => ({ ...scan, confirm: undefined }))]
      for (const scan of scans.slice(-kept.length)) void send(scan, 0)
    },
    closeAlert: (scanId: string) => update(scanId, { isAlertClosed: true }),
    /** No more retries, for when somebody else signs in. */
    stop() {
      isStopped = true
      for (const timer of timers.values()) clearTimeout(timer)
    },
    scans: () => scans,
    unsaved: () => scans.filter(({ state }) => state !== 'done').length,
  }
}

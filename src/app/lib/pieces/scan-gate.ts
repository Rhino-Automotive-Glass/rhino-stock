/**
 * The camera reads the same label many times per second. The gate turns that
 * into scans: a label counts again only after being out of view for a moment.
 * Times are milliseconds on any one clock.
 */
export function createScanGate(outOfViewMs = 1500) {
  const lastSeen = new Map<number, number>()
  const isInView = (id: number, now: number) => now - (lastSeen.get(id) ?? -Infinity) < outOfViewMs

  return {
    /** The labels in this frame; returns those that count as a new scan. */
    see(ids: number[], now: number): number[] {
      const scans = [...new Set(ids)].filter((id) => !isInView(id, now))
      for (const id of ids) lastSeen.set(id, now)
      return scans
    },
    /**
     * A frame while scanning is paused. Labels already in view stay in view, so
     * closing an alert does not scan them again; new ones wait for `see`.
     */
    hold(ids: number[], now: number) {
      for (const id of ids) if (isInView(id, now)) lastSeen.set(id, now)
    },
  }
}

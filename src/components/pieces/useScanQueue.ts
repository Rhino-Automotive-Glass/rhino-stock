import { useCallback, useSyncExternalStore } from "react";
import { postJson, type Saved } from "@/app/lib/pieces/client";
import { createScanQueue, type QueuedScan } from "@/app/lib/pieces/scan-queue";
import type { PickUpResponse, ScanInResponse } from "@/types/pieces";
import { readStored, writeStored } from "./stored";

/**
 * One queue while the app is open, not one per visit to the page: going to
 * another page and back finds the same list, and what was not saved keeps trying.
 * Browser only: on the server it would be shared by everyone.
 */
function makeQueue<R>(stored: string, save: (scan: QueuedScan<R>, userId: string) => Promise<Saved<R>>) {
  const none: QueuedScan<R>[] = [];
  let current: { userId: string; queue: ReturnType<typeof createScanQueue<R>> } | undefined;
  const listeners = new Set<() => void>();

  function queueOf(userId: string) {
    if (current?.userId !== userId) {
      current?.queue.stop(); // or it would save with the new person's name
      const queue = createScanQueue<R>((scan) => save(scan, userId), (scans) => {
        const unsaved = scans.filter(({ state }) => state !== "done");
        writeStored(stored, userId, unsaved.length > 0 ? unsaved : null);
        listeners.forEach((listener) => listener());
      });
      current = { userId, queue };
      queue.restore(readStored<QueuedScan<R>[]>(stored, userId) ?? none);
    }
    return current!.queue;
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };

  return function useQueue(userId: string) {
    const getQueue = useCallback(() => queueOf(userId), [userId]);
    const scans = useSyncExternalStore(subscribe, () => getQueue().scans(), () => none);
    return { scans, getQueue };
  };
}

/** Entrada: pieces scanned into a rack. */
export const useScanQueue = makeQueue<ScanInResponse>("escaneos-sin-guardar", (scan, userId) =>
  postJson<ScanInResponse>("/api/pieces/in", {
    actor_id: userId,
    piece_id: scan.pieceId,
    rack: scan.rack,
    scan_id: scan.scanId,
    confirm: scan.confirm,
  })
);

/** Mover: pieces scanned into the hand. */
export const usePickUpQueue = makeQueue<PickUpResponse>("levantadas-sin-guardar", (scan, userId) =>
  postJson<PickUpResponse>("/api/pieces/pick-up", { actor_id: userId, piece_ids: [scan.pieceId], scan_id: scan.scanId })
);

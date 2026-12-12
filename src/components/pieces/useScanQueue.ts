import { useCallback, useSyncExternalStore } from "react";
import { postJson } from "@/app/lib/pieces/client";
import { createScanQueue, type QueuedScan } from "@/app/lib/pieces/scan-queue";
import type { ScanInResponse } from "@/types/pieces";
import { readStored, writeStored } from "./stored";

const STORED = "escaneos-sin-guardar";
const NONE: QueuedScan[] = [];

const save = (scan: QueuedScan) =>
  postJson<ScanInResponse>("/api/pieces/in", {
    piece_id: scan.pieceId,
    rack: scan.rack,
    scan_id: scan.scanId,
    confirm: scan.confirm,
  });

let current: { userId: string; queue: ReturnType<typeof createScanQueue> } | undefined;
const listeners = new Set<() => void>();

// One queue while the app is open, not one per visit to the page: going to
// another page and back finds the same list, and what was not saved keeps trying.
// Browser only: on the server it would be shared by everyone.
function queueOf(userId: string) {
  if (current?.userId !== userId) {
    current?.queue.stop(); // or it would save with the new person's name
    const queue = createScanQueue(save, (scans) => {
      const unsaved = scans.filter(({ state }) => state !== "done");
      writeStored(STORED, userId, unsaved.length > 0 ? unsaved : null);
      listeners.forEach((listener) => listener());
    });
    current = { userId, queue };
    queue.restore(readStored<QueuedScan[]>(STORED, userId) ?? NONE);
  }
  return current!.queue;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useScanQueue(userId: string) {
  const getQueue = useCallback(() => queueOf(userId), [userId]);
  const scans = useSyncExternalStore(subscribe, () => getQueue().scans(), () => NONE);
  return { scans, getQueue };
}

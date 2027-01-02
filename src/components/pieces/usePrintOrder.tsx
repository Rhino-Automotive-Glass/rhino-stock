"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import type { StockPiece } from "@/types/pieces";
import { readStored, writeStored } from "./stored";

interface Order {
  id: string;
  product: { id: string; code: string };
  quantity: number;
  /** Null for a batch of unassigned labels. */
  rack: string | null;
}

const STORE = "impresiones-pendientes";
const changed = "stock-print-orders-changed";
const orders = (userId: string) => readStored<Order[]>(STORE, userId) ?? [];

function store(userId: string, list: Order[]) {
  const saved = writeStored(STORE, userId, list.length ? list : null);
  window.dispatchEvent(new Event(changed));
  return saved;
}

function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  return () => window.removeEventListener(changed, notify);
}

// A response can be lost even between the successful POST and the print page.
// Keep the request until that page actually opens.
export function finishPrint(userId: string, batchId: string) {
  const list = orders(userId);
  if (list.some(({ id }) => id === batchId)) store(userId, list.filter(({ id }) => id !== batchId));
}

export function usePrintOrder(userId: string, rack: string | null) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshot = useSyncExternalStore(subscribe, () => JSON.stringify(orders(userId)), () => "[]");
  const pending = (JSON.parse(snapshot) as Order[]).filter((order) => order.rack === rack);

  async function submit(product: Order["product"], quantity: number) {
    if (busy) return;
    const list = orders(userId);
    const previous = list.find((order) =>
      order.rack === rack && order.product.id === product.id && order.quantity === quantity
    );
    const order = previous ?? { id: crypto.randomUUID(), product, quantity, rack };
    if (!previous && !store(userId, [...list, order])) {
      setError("No se pudo conservar la solicitud. Libera espacio en el navegador y vuelve a intentar.");
      return;
    }

    setBusy(true);
    setError(null);
    const body = { actor_id: userId, product_code_id: product.id };
    const result = rack === null
      ? await postJson<{ pieces: StockPiece[] }>("/api/labels", { ...body, quantity, batch_id: order.id })
      : await postJson<{ piece: StockPiece }>("/api/pieces/register", { ...body, rack, request_id: order.id });

    if (!result.ok) {
      // A refusal on a retry says nothing about a previous attempt that lost its reply.
      if (!previous && !result.retry) finishPrint(userId, order.id);
      setBusy(false);
      setError(result.message);
      return;
    }

    const query = "piece" in result.value && rack !== null
      ? `pieza=${result.value.piece.id}&rack=${encodeURIComponent(rack)}`
      : `lote=${order.id}`;
    router.push(`/etiquetas/imprimir?${query}`);
  }

  const recovery = !busy && pending.map((order) => (
    <div key={order.id} className="space-y-2 text-sm text-amber-800 dark:text-amber-200">
      <p>Impresión pendiente de {order.product.code} {rack ? `en ${rack}` : `(×${order.quantity})`}. Retoma la solicitud para evitar duplicados.</p>
      <button type="button" className="btn btn-md btn-secondary" onClick={() => submit(order.product, order.quantity)}>
        Retomar impresión
      </button>
    </div>
  ));

  return { submit, recovery, busy, error };
}

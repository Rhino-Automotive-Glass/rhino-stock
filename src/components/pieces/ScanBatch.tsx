"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { branding } from "@/app/lib/deployment";
import { eligible, validBatch, validIds, type BatchRequest, type BatchResult, type CheckedLabel, type Operation } from "@/app/lib/pieces/batch";
import { postJson } from "@/app/lib/pieces/client";
import { MAX_MOVE } from "@/app/lib/pieces/move";
import { refusedCodeMessage } from "@/app/lib/pieces/scan-messages";
import { describeNumber } from "@/app/lib/pieces/text";
import type { Area } from "@/app/lib/racks/areas";
import { useInventoryCheck, useInventoryTrust } from "@/components/access/InventoryGuard";
import { BatchReview, LabelInfo, operations, quantity } from "./BatchReview";
import { ErrorMessage } from "./ErrorMessage";
import { Scanner, playSound } from "./Scanner";
import { readStored, writeStored } from "./stored";
import { TypedPiece } from "./TypedPiece";
import { useLeaveWarning } from "./useLeaveWarning";

type Props = { userId: string; canView: boolean; areas: Area[]; failed: boolean };
type Row = { id: number; label?: CheckedLabel; error?: string };
type Draft = { ids: number[]; pending: BatchRequest | null };
const stored = "escaneo-por-grupos";
const endpoint = "/api/pieces/batch";
const never = () => () => {};

export function ScanBatch(props: Props) {
  const mounted = useSyncExternalStore(never, () => true, () => false);
  return mounted ? <ScanList {...props} /> : <p role="status">Preparando escáner…</p>;
}

function ScanList({ userId, canView, areas, failed }: Props) {
  const router = useRouter();
  const details = useInventoryTrust() && canView;
  const checkAccess = useInventoryCheck();
  const [draft] = useState(() => {
    const value = readStored<Draft>(stored, userId);
    return value && validIds(value.ids) ? value : null;
  });
  const [rows, setRows] = useState<Row[]>(() => draft?.ids.map((id) => ({ id })) ?? []);
  const [pending, setPending] = useState(() => validBatch(draft?.pending) ? draft.pending : null);
  const [review, setReview] = useState<Operation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(draft ? "Lista recuperada. Revisa las etiquetas pendientes." : "");
  const [storageFailed, setStorageFailed] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const checking = useRef(new WeakSet<Row>());
  const saving = useRef(false);
  const hasRacks = areas.some((area) => area.racks.length);
  const loading = rows.some((row) => !row.label && !row.error);
  const labels = rows.flatMap((row) => row.label ? [row.label] : []);
  const group = (operation: Operation) => labels.filter((label) => eligible(label, operation));

  useLeaveWarning(rows.length > 0, "Hay etiquetas pendientes. ¿Salir de todos modos?");

  // Store numbers, never product or holder data. Recheck after reload.
  useEffect(() => {
    const ids = rows.map(({ id }) => id);
    const ok = writeStored(stored, userId, ids.length ? { ids, pending } : null);
    if (!ok && ids.length) queueMicrotask(() => setStorageFailed(true));
  }, [rows, pending, userId]);

  // Queue immediately, resolve in place. A lookup for a removed and rescanned
  // number must not overwrite the newer row, even if responses arrive reversed.
  useEffect(() => {
    if (pending) return;
    const waiting = rows.filter((row) => !row.label && !row.error && !checking.current.has(row));
    if (!waiting.length) return;
    waiting.forEach((row) => checking.current.add(row));
    const ids = waiting.map(({ id }) => id);
    void postJson<CheckedLabel[]>(endpoint, { actor_id: userId, action: "check", ids }).then((answer) => {
      if (!answer.ok && !answer.retry) checkAccess();
      if (answer.ok && canView && answer.value.some((label) => label.result !== "unknown" && !label.etiquetado)) {
        checkAccess();
      }
      const results = new Map(answer.ok ? answer.value.map((label) => [label.id, label]) : []);
      if (answer.ok && answer.value.some((label) => !eligible(label, "in") && !eligible(label, "out"))) playSound("alert");
      setRows((current) => current.map((row) => {
        if (!waiting.includes(row)) return row;
        const label = results.get(row.id);
        return label ? { id: row.id, label } : { id: row.id, error: answer.ok ? "Sin respuesta" : answer.message };
      }));
    });
  }, [rows, userId, checkAccess, pending, canView]);

  const lastId = rows.at(-1)?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lastId]);

  function add(id: number) {
    if (pending || review || saving.current) return;
    setError("");
    if (rows.some((row) => row.id === id)) return setNotice(`${describeNumber(id)} ya está en la lista.`);
    if (rows.length >= MAX_MOVE) return setError(`Hay ${MAX_MOVE} etiquetas. Procesa un grupo para seguir escaneando.`);
    setNotice("");
    setRows((current) => current.length >= MAX_MOVE || current.some((row) => row.id === id) ? current : [...current, { id }]);
    playSound("scannedIn");
  }

  async function save(request: BatchRequest) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setReview(null);
    setError("");
    setNotice("");
    setStorageFailed(!writeStored(stored, userId, { ids: rows.map(({ id }) => id), pending: request }));
    setPending(request);
    const answer = await postJson<BatchResult>(endpoint, { actor_id: userId, ...request });
    saving.current = false;
    setBusy(false);
    if (!answer.ok) {
      if (!answer.retry) checkAccess();
      if (!pending && !answer.retry && !answer.isUnclear) setPending(null);
      setError(answer.message);
      playSound("alert");
      return;
    }
    const result = answer.value;
    setPending(null);
    if (result.result === "saved") {
      const count = quantity(Object.keys(request.versions).length);
      const message = request.action === "in" ? "Entrada registrada" : request.action === "move" ? "Movimiento registrado" : "Salida registrada";
      setRows((current) => current.filter(({ id }) => !Object.hasOwn(request.versions, id)));
      setNotice(`${message}: ${count}${request.destination ? ` en ${request.destination.name}` : request.action === "sold" ? " por venta" : " por rotura"}.`);
      router.refresh();
      playSound(request.destination ? "savedIn" : "savedOut");
      return;
    }
    if (result.result === "unknown_rack") {
      setError("El destino cambió. Elige el área y el rack de nuevo.");
      router.refresh();
    } else {
      const ids = result.pieces.map(({ id }) => id);
      const numbers = ids.slice(0, 5).map(describeNumber).join(", ") + (ids.length > 5 ? ` y ${ids.length - 5} más` : "");
      setError(result.result === "same_rack"
        ? `Sin cambios. Ya en ese rack: ${numbers}. Desmarca esas piezas o elige otro rack.`
        : `No se guardó el grupo. Revisa las etiquetas que cambiaron: ${numbers}.`);
      setRows((current) => current.map((row) => ids.includes(row.id) ? { id: row.id } : row));
    }
    playSound("alert");
  }

  if (pending) {
    const ids = Object.keys(pending.versions).map(Number);
    return (
      <section className="card space-y-4 p-4 sm:p-6">
        <h3 className="font-semibold" role="status">{busy ? "Guardando…" : "Confirmación pendiente"}</h3>
        <p className="break-words text-sm">
          {pending.action === "in" ? "Entrada" : pending.action === "move" ? "Mover" : pending.action === "sold" ? "Venta" : "Rotura"}
          {pending.destination && ` → ${pending.destination.area} / ${pending.destination.name}`} · {quantity(ids.length)}
        </p>
        <p className="max-h-48 overflow-y-auto text-sm">{ids.map(describeNumber).join(", ")}</p>
        {storageFailed && <ErrorMessage>No cierres la página. El navegador no pudo guardar esta solicitud.</ErrorMessage>}
        {!busy && (
          <>
            <ErrorMessage>{error} Todavía no se sabe si se guardó. Reintenta la misma operación para comprobarlo sin duplicarla.</ErrorMessage>
            <button type="button" className="btn btn-primary btn-md" onClick={() => save(pending)}>Reintentar</button>
          </>
        )}
      </section>
    );
  }

  if (review) return (
    <BatchReview operation={review} labels={group(review)} total={rows.length} areas={areas} details={details}
      onCancel={() => setReview(null)} onConfirm={save} />
  );

  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section aria-label="Lector de etiquetas" className="card space-y-4 p-4 sm:p-5">
        <Scanner paused={rows.length >= MAX_MOVE} onScan={add} onUnknown={(kind) => {
          setError(refusedCodeMessage(kind, branding.productName));
          playSound("alert");
        }} />
        <TypedPiece onScan={add} disabled={rows.length >= MAX_MOVE} />
        {rows.length >= MAX_MOVE && <p role="status">Lista llena. Procesa un grupo para seguir escaneando.</p>}
      </section>
      <section aria-labelledby="scan-list" className="card space-y-3 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 id="scan-list" className="font-semibold">Etiquetas escaneadas</h3>
          <span aria-live="polite" className="text-sm tabular-nums text-gray-600 dark:text-gray-300">{rows.length} / {MAX_MOVE}</span>
        </div>
        {notice && <p role="status" className="break-words text-sm font-medium text-blue-700 dark:text-blue-300">{notice}</p>}
        {error && <ErrorMessage>{error}</ErrorMessage>}
        {storageFailed && <ErrorMessage>No se pudo conservar la lista en este navegador. No cierres la página.</ErrorMessage>}
        {!rows.length ? (
          <p className="rounded-lg border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300">
            {notice ? "No quedan etiquetas pendientes." : "Escanea una etiqueta o escribe su número para empezar."}
          </p>
        ) : (
          <ul ref={list} aria-labelledby="scan-list" className="max-h-[40dvh] divide-y divide-gray-200 overflow-y-auto border-y border-gray-200 dark:divide-gray-700 dark:border-gray-700">
            {rows.map(({ id, label, error }) => (
              <li key={id} className="flex min-h-16 items-center gap-2 py-2">
                {label ? <LabelInfo label={label} details={details} /> : (
                  <span className="min-w-0 break-words text-sm">{describeNumber(id)}<br />{error ?? "Verificando…"}</span>
                )}
                <div className="ml-auto flex shrink-0 flex-wrap">
                  {error && <button className="btn px-2 text-sm text-blue-700 dark:text-blue-300" type="button"
                    onClick={() => setRows((current) => current.map((row) => row.id === id ? { id } : row))}>Reintentar</button>}
                  <button type="button" aria-label={`Quitar ${describeNumber(id)}`}
                    className="btn px-2 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
                    onClick={() => {
                      setRows((current) => current.filter((row) => row.id !== id));
                      setNotice("");
                      setError("");
                    }}>Quitar</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {rows.length > 0 && <p className="text-sm text-gray-600 dark:text-gray-300" aria-live="polite">
          {loading ? "Verificando etiquetas…" : "Entrada para piezas nuevas. Mover y Salida para piezas en inventario."}
        </p>}
        {!hasRacks && <p role="alert" className="text-sm">
          {failed ? "No se pudieron cargar los racks." : "No hay racks disponibles para entrada o movimiento."}{" "}
          <button type="button" className="btn px-2 text-blue-700 dark:text-blue-300" onClick={() => router.refresh()}>Actualizar</button>
        </p>}
        <div className="grid grid-cols-3 gap-2">
          {(["in", "move", "out"] as const).map((operation) => {
            const count = group(operation).length;
            return (
              <button key={operation} type="button" disabled={loading || !count || (operation !== "out" && !hasRacks)}
                className="btn btn-secondary flex-wrap gap-1 px-1 py-2 text-sm sm:text-base"
                onClick={() => { setError(""); setNotice(""); setReview(operation); }}>
                {operations[operation]} <span className="tabular-nums">({count})</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

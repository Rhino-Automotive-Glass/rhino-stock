"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import { ErrorMessage } from "./ErrorMessage";
import { formatPieceNumber } from "@/app/lib/pieces/labels";
import { groupLabels } from "@/app/lib/pieces/label-lists";
import { LabelDialog, type ListedLabel } from "./LabelDialog";

/** Chips shown per product before "y N más". */
const MOST_CHIPS = 30;

export interface LabelList {
  labels: ListedLabel[];
  /** All that match, also those not loaded. */
  total: number;
}

const LISTS = {
  free: {
    title: "Libres para usar",
    tab: "Libres",
    empty: "No hay etiquetas libres. Puedes imprimir nuevas etiquetas.",
    accent: "text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-400/10",
  },
  used: {
    title: "Asignadas",
    tab: "Asignadas",
    empty: "Ninguna etiqueta está en un rack todavía.",
    accent: "text-sky-700 bg-sky-50 dark:text-sky-300 dark:bg-sky-400/10",
  },
};
type Kind = keyof typeof LISTS;

/**
 * Free labels (printed, waiting for a piece) and assigned ones (on a piece in a
 * rack), side by side on a computer and as two tabs on a phone.
 */
export function LabelLists({
  userId,
  free,
  used,
  isSearching,
  loadLimit,
}: {
  userId: string;
  free: LabelList;
  used: LabelList;
  isSearching: boolean;
  loadLimit: number;
}) {
  const [tab, setTab] = useState<Kind>("free");
  const [open, setOpen] = useState<ListedLabel | null>(null);
  const lists = { free, used };

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Etiquetas" className="flex border-b border-gray-200 dark:border-gray-700 lg:hidden">
        {(["free", "used"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            role="tab"
            id={`tab-${kind}`}
            aria-selected={tab === kind}
            aria-controls={`list-${kind}`}
            onClick={() => setTab(kind)}
            className={`-mb-px flex-1 border-b-2 px-4 py-3 text-center font-medium ${
              tab === kind
                ? "border-blue-600 text-blue-600 dark:text-blue-400"
                : "border-transparent text-gray-600 dark:text-gray-400"
            }`}
          >
            {LISTS[kind].tab} ({lists[kind].total})
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        {(["free", "used"] as const).map((kind) => (
          <List
            key={kind}
            kind={kind}
            userId={userId}
            list={lists[kind]}
            isSearching={isSearching}
            loadLimit={loadLimit}
            className={tab === kind ? "" : "hidden lg:block"}
            onOpen={setOpen}
          />
        ))}
      </div>

      {open && <LabelDialog key={open.id} label={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function List({
  kind,
  userId,
  list: loaded,
  isSearching,
  loadLimit,
  className,
  onOpen,
}: {
  kind: Kind;
  userId: string;
  list: LabelList;
  isSearching: boolean;
  loadLimit: number;
  className: string;
  onOpen: (label: ListedLabel) => void;
}) {
  const router = useRouter();
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [cancelled, setCancelled] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [report, setReport] = useState<{ count: number; failed: { id: number; message: string }[] } | null>(null);
  const working = useRef(false);

  // Hide confirmed cancellations immediately, even before the server refresh finishes.
  const visible = loaded.labels.filter(({ id }) => !cancelled.has(id));
  const list = { labels: visible, total: loaded.total - (loaded.labels.length - visible.length) };
  const selected = visible.filter(({ id }) => chosen.has(id)).map(({ id }) => id);
  const inSelection = kind === "free" && selecting;

  function toggle(ids: number[]) {
    setChosen((previous) => {
      const next = new Set(previous);
      const remove = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (remove) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function cancelSelected() {
    if (!inSelection || !selected.length || working.current) return;
    if (!confirm(`¿Cancelar ${selected.length} etiquetas seleccionadas? Ya no se podrán usar.`)) return;
    working.current = true;
    setBusy(true);
    setProcessed(0);
    setReport(null);

    const succeeded: number[] = [];
    const failed: { id: number; message: string }[] = [];
    // Reuse the audited single-label action, which locks each row and rejects
    // already assigned pieces. Bound concurrency to avoid flooding the API.
    for (let offset = 0; offset < selected.length; offset += 8) {
      const results = await Promise.all(selected.slice(offset, offset + 8).map(async (id) => {
        const result = await postJson(`/api/labels/${id}/cancel`, {
          scan_id: crypto.randomUUID(),
          actor_id: userId,
        });
        if (result.ok) succeeded.push(id);
        else failed.push({ id, message: result.message });
        return result;
      }));
      setProcessed(succeeded.length + failed.length);
      // Do not keep sending hundreds of requests if the connection is down.
      if (results.every((result) => !result.ok && result.retry)) {
        failed.push(...selected.slice(offset + 8).map((id) => ({ id, message: "No se intentó por falta de conexión" })));
        break;
      }
    }
    setCancelled((previous) => new Set([...previous, ...succeeded]));
    setChosen(new Set(failed.map(({ id }) => id)));
    setReport({ count: succeeded.length, failed });
    if (!failed.length) setSelecting(false);
    setBusy(false);
    working.current = false;
    router.refresh();
  }

  const { title, empty, accent } = LISTS[kind];
  const byId = new Map(list.labels.map((label) => [label.id, label]));
  const groups = groupLabels(list.labels);

  return (
    <section id={`list-${kind}`} aria-labelledby={`title-${kind}`} className={`card p-5 md:p-6 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
          <span id={`title-${kind}`}>{title}</span>
          <span className={`rounded-full px-2 py-0.5 text-sm tabular-nums ${accent}`}>{list.total}</span>
        </h3>
        {kind === "free" && list.labels.length > 0 && !selecting && (
          <button type="button" className="btn btn-md btn-secondary" onClick={() => { setSelecting(true); setReport(null); }}>
            Seleccionar etiquetas
          </button>
        )}
      </div>
      {inSelection && (
        <div className="mt-4 space-y-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          <p className="text-sm text-gray-600 dark:text-gray-300">Selecciona las etiquetas libres que quieres cancelar.</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy || !visible.length} onClick={() => toggle(visible.map(({ id }) => id))} className="btn btn-md btn-secondary">
              {selected.length === visible.length && visible.length > 0 ? "Deseleccionar todas" : `Seleccionar todas (${visible.length})`}
            </button>
            <button type="button" disabled={busy} onClick={() => { setSelecting(false); setChosen(new Set()); }} className="btn btn-md btn-secondary">
              Salir de selección
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm font-medium tabular-nums">{busy ? `Procesadas: ${processed} de ${selected.length}` : `${selected.length} seleccionadas`}</p>
            <button type="button" disabled={busy || selected.length === 0} onClick={cancelSelected} className="btn btn-md btn-danger">
              {busy ? "Cancelando etiquetas..." : `Cancelar seleccionadas (${selected.length})`}
            </button>
          </div>
        </div>
      )}
      {report && (
        <div className="mt-4 space-y-2">
          {report.count > 0 && <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-300">{report.count} etiquetas canceladas.</p>}
          {report.failed.length > 0 && (
            <ErrorMessage>
              No se confirmó la cancelación de {report.failed.length} etiquetas. Revisa su estado y vuelve a intentar si siguen libres.
              <ul className="mt-2 max-h-40 list-disc overflow-y-auto pl-5 text-sm">
                {report.failed.map(({ id, message }) => <li key={id}>No. {formatPieceNumber(id)}: {message}</li>)}
              </ul>
            </ErrorMessage>
          )}
        </div>
      )}

      {groups.length === 0 ? (
        <p className="mt-3 text-gray-600 dark:text-gray-400">{isSearching ? "Ninguna coincide con la búsqueda." : empty}</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {groups.map(({ etiquetado, pieces }) => (
            <li key={etiquetado} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words font-semibold text-gray-900 dark:text-white">{etiquetado}</span>
                <div className="flex items-center gap-2">
                  {inSelection && pieces.length > 1 && (
                    <button type="button" disabled={busy} onClick={() => toggle(pieces.map(({ id }) => id))}
                      aria-label={`${pieces.every(({ id }) => chosen.has(id)) ? "Deseleccionar" : "Seleccionar"} producto ${etiquetado}`}
                      className="btn min-h-11 px-2 text-sm text-blue-600 dark:text-blue-400">
                      {pieces.every(({ id }) => chosen.has(id)) ? "Deseleccionar grupo" : "Seleccionar grupo"}
                    </button>
                  )}
                  <span className="flex-none text-sm tabular-nums text-gray-500 dark:text-gray-400">{pieces.length}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pieces.slice(0, inSelection ? pieces.length : MOST_CHIPS).map(({ id, ubicacion, holder }) => {
                  const number = `No. ${formatPieceNumber(id)}`;
                  const place = holder ? `en la mano de ${holder}` : ubicacion ? `en ${ubicacion}` : null;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => inSelection ? toggle([id]) : onOpen(byId.get(id)!)}
                      aria-pressed={inSelection ? chosen.has(id) : undefined}
                      aria-haspopup={inSelection ? undefined : "dialog"}
                      disabled={inSelection && busy}
                      aria-label={place ? `${number}, ${place}` : number}
                      className={`flex items-center gap-1.5 min-h-11 rounded-md border px-2 py-1 text-sm tabular-nums disabled:opacity-60 ${
                        inSelection && chosen.has(id)
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-gray-200 bg-white text-gray-800 hover:border-blue-400 dark:border-gray-600 dark:bg-gray-900/40 dark:text-gray-100 dark:hover:border-blue-400"
                      }`}
                    >
                      {inSelection && <span aria-hidden="true">{chosen.has(id) ? "✓" : "□"}</span>}
                      <span>{number}</span>
                      {holder ? (
                        <span className="rounded bg-amber-100 px-1 text-xs font-medium text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">
                          en mano
                        </span>
                      ) : (
                        ubicacion && (
                          <span className="rounded bg-sky-100 px-1 text-xs font-medium text-sky-800 dark:bg-sky-400/15 dark:text-sky-200">
                            {ubicacion}
                          </span>
                        )
                      )}
                    </button>
                  );
                })}
                {!inSelection && pieces.length > MOST_CHIPS && (
                  <span className="self-center text-sm text-gray-500 dark:text-gray-400">
                    y {pieces.length - MOST_CHIPS} más
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {list.labels.length < list.total && (
        <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">
          Se muestran hasta {loadLimit} de las más recientes. Busca un número o producto para ver otras.
        </p>
      )}
    </section>
  );
}

"use client";

import { useState } from "react";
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
    empty: "No hay etiquetas libres. Imprime nuevas arriba.",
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
  free,
  used,
  isSearching,
  loadLimit,
}: {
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
  list,
  isSearching,
  loadLimit,
  className,
  onOpen,
}: {
  kind: Kind;
  list: LabelList;
  isSearching: boolean;
  loadLimit: number;
  className: string;
  onOpen: (label: ListedLabel) => void;
}) {
  const { title, empty, accent } = LISTS[kind];
  const byId = new Map(list.labels.map((label) => [label.id, label]));
  const groups = groupLabels(list.labels);

  return (
    <section id={`list-${kind}`} aria-labelledby={`title-${kind}`} className={`card p-5 md:p-6 ${className}`}>
      <h3 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
        <span id={`title-${kind}`}>{title}</span>
        <span className={`rounded-full px-2 py-0.5 text-sm tabular-nums ${accent}`}>{list.total}</span>
      </h3>

      {groups.length === 0 ? (
        <p className="mt-3 text-gray-600 dark:text-gray-400">{isSearching ? "Ninguna coincide con la búsqueda." : empty}</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {groups.map(({ etiquetado, pieces }) => (
            <li key={etiquetado} className="space-y-2">
              <p className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words font-semibold text-gray-900 dark:text-white">{etiquetado}</span>
                <span className="flex-none text-sm tabular-nums text-gray-500 dark:text-gray-400">{pieces.length}</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {pieces.slice(0, MOST_CHIPS).map(({ id, ubicacion, holder }) => {
                  const number = `No. ${formatPieceNumber(id)}`;
                  const place = holder ? `en la mano de ${holder}` : ubicacion ? `en ${ubicacion}` : null;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onOpen(byId.get(id)!)}
                      aria-label={place ? `${number}, ${place}` : number}
                      className="flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2 py-1 text-sm tabular-nums text-gray-800 hover:border-blue-400 dark:border-gray-600 dark:bg-gray-900/40 dark:text-gray-100 dark:hover:border-blue-400"
                    >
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
                {pieces.length > MOST_CHIPS && (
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
          Se muestran las {loadLimit} más recientes. Busca un número o producto para ver otras.
        </p>
      )}
    </section>
  );
}

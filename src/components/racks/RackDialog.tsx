"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getJson } from "@/app/lib/pieces/client";
import { MAX_MOVE } from "@/app/lib/pieces/move";
import { formatPieceNumber } from "@/app/lib/pieces/labels";
import { countPieces, type RackContent } from "@/app/lib/racks/stock";
import { Inventory, useInventoryCheck } from "@/components/access/InventoryGuard";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { RackIcon } from "./icons";

interface Contents {
  name: string;
  area: string;
  products: RackContent[];
}

/** Mover: what the rack window can do with a person's hand. Each answers true when it is done. */
export interface RackMoving {
  /** Pieces ticked in the hand, that "Dejar … aquí" puts in this rack. */
  handCount: number;
  onPickUp: (pieceIds: number[]) => Promise<boolean>;
  onPutDown: () => Promise<boolean>;
}

/**
 * What is in a rack: each product with the numbers of its labels, and the rows
 * of the manual count. Opens over the page; Escape, the backdrop or Cerrar close it.
 * `onChoose` adds "Agregar piezas a <rack>", the button that starts adding to it.
 * `moving` makes the labels choosable, to pick them up, and puts the hand down here.
 * Without `canView` it asks for nothing and only offers those buttons.
 */
export function RackDialog({
  rackId,
  name,
  canView,
  onClose,
  onChoose,
  moving,
}: {
  rackId: number;
  name: string;
  /** This person may see the inventory. */
  canView: boolean;
  onClose: () => void;
  onChoose?: () => void;
  moving?: RackMoving;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const [read, setRead] = useState<Contents | null>(null);
  // Read before the permission was taken away, with the window open: gone too.
  const contents = canView ? read : null;
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [isBusy, setIsBusy] = useState(false);
  const checkAccess = useInventoryCheck();

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    choose.current?.focus(); // the likely next step; Escape still closes
    return () => element.close();
  }, []);

  useEffect(() => {
    if (!canView) return;
    let isCurrent = true;
    getJson<Contents>(`/api/racks/${rackId}`).then((answer) => {
      if (!isCurrent) return;
      if (answer.ok) return setRead(answer.value);
      setError(answer.message);
      if (!answer.retry) checkAccess();
    });
    return () => {
      isCurrent = false;
    };
  }, [rackId, canView, checkAccess]);

  const labelled = contents?.products.reduce((sum, { pieces }) => sum + pieces.length, 0) ?? 0;
  const all = contents?.products.flatMap(({ pieces }) => pieces) ?? [];
  const batch = all.slice(0, MAX_MOVE);
  const isAllChosen = batch.length > 0 && batch.every((id) => chosen.has(id));

  const toggle = (id: number) =>
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const run = async (action: () => Promise<boolean>) => {
    setIsBusy(true);
    const isDone = await action();
    setIsBusy(false);
    if (isDone) onClose();
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="rack-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose(); // the backdrop
      }}
      className="m-auto w-[min(34rem,calc(100%-1.5rem))] max-h-[85vh] rounded-xl border border-gray-200 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-gray-950/60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex items-start gap-3 border-b border-gray-200 p-5 dark:border-gray-700">
          <span className="flex h-11 w-11 flex-none items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300">
            <RackIcon className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-auto">
            <h2 id="rack-dialog-title" className="break-words text-lg font-semibold">
              Rack {name}
            </h2>
            {canView && (
              <Inventory>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {contents ? `Área ${contents.area}. ${countPieces(labelled)} con etiqueta.` : error ? "" : "Cargando…"}
                </p>
              </Inventory>
            )}
          </div>
        </div>

        <div className="flex-auto space-y-4 overflow-y-auto p-5">
          {!canView && (
            <p className="text-gray-600 dark:text-gray-400">Tu cuenta no puede ver lo que hay en este rack.</p>
          )}
          {canView && error && <ErrorMessage>{error}</ErrorMessage>}
          <Inventory className="space-y-4">
            {contents && contents.products.length === 0 && (
              <p className="text-gray-600 dark:text-gray-400">Este rack está vacío.</p>
            )}
            {moving && all.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  {all.length > MAX_MOVE
                    ? `Elegiste ${chosen.size} de ${all.length}. Máximo ${MAX_MOVE} a la vez.`
                    : "Elige las que levantas."}
                </p>
                <button
                  type="button"
                  disabled={isBusy}
                  aria-pressed={isAllChosen}
                  onClick={() => setChosen(isAllChosen ? new Set() : new Set(batch))}
                  className="btn px-3 py-1.5 text-sm border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
                >
                  {all.length > MAX_MOVE ? `Primeras ${MAX_MOVE}` : `Todas (${all.length})`}
                </button>
              </div>
            )}
            {contents && contents.products.length > 0 && (
              <ul className="space-y-4">
                {contents.products.map(({ etiquetado, pieces, rows, counted }) => (
                  <li key={etiquetado} className="space-y-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 break-words font-semibold">{etiquetado}</span>
                      {pieces.length > 0 && (
                        <span className="flex-none text-sm tabular-nums text-gray-500 dark:text-gray-400">
                          {countPieces(pieces.length)}
                        </span>
                      )}
                    </div>
                    {pieces.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {pieces.map((id) =>
                          moving ? (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={chosen.has(id)}
                              disabled={isBusy || (!chosen.has(id) && chosen.size >= MAX_MOVE)}
                              onClick={() => toggle(id)}
                              className={`rounded-md border px-2 py-1 text-sm tabular-nums ${
                                chosen.has(id)
                                  ? "border-blue-600 bg-blue-600 text-white"
                                  : "border-sky-200 bg-sky-50 text-sky-800 hover:border-sky-400 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200 dark:hover:border-sky-300"
                              }`}
                            >
                              <span aria-hidden="true">{chosen.has(id) ? "✓ " : ""}</span>
                              No. {formatPieceNumber(id)}
                            </button>
                          ) : (
                            <Link
                              key={id}
                              href={`/p/${id}`}
                              className="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-sm tabular-nums text-sky-800 hover:border-sky-400 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200 dark:hover:border-sky-300"
                            >
                              No. {formatPieceNumber(id)}
                            </Link>
                          )
                        )}
                      </div>
                    )}
                    {rows > 0 && (
                      <p className="text-sm text-gray-600 dark:text-gray-400">
                        {counted === null ? "En el conteo manual" : `${counted} del conteo manual`}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Inventory>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-gray-200 p-4 dark:border-gray-700">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-md border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
          >
            Cerrar
          </button>
          {onChoose && (
            <button ref={choose} type="button" onClick={onChoose} className="btn btn-primary btn-md">
              Agregar piezas a {name}
            </button>
          )}
          {moving && moving.handCount > 0 && (
            <button
              ref={choose}
              type="button"
              disabled={isBusy}
              onClick={() => run(moving.onPutDown)}
              className={`btn btn-md ${chosen.size > 0 ? "border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white" : "btn-primary"}`}
            >
              Dejar {countPieces(moving.handCount)} aquí
            </button>
          )}
          {moving && chosen.size > 0 && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => run(() => moving.onPickUp([...chosen]))}
              className="btn btn-primary btn-md"
            >
              Levantar {countPieces(chosen.size)}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

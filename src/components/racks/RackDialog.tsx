"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getJson } from "@/app/lib/pieces/client";
import { formatPieceNumber } from "@/app/lib/pieces/labels";
import { countPieces, type RackContent } from "@/app/lib/racks/stock";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { RackIcon } from "./icons";

interface Contents {
  name: string;
  area: string;
  products: RackContent[];
}

/**
 * What is in a rack: each product with the numbers of its labels, and the rows
 * of the manual count. Opens over the page; Escape, the backdrop or Cerrar close it.
 * `onChoose` adds "Registrar en <rack>"; `registerHref` a link to Registrar instead.
 */
export function RackDialog({
  rackId,
  name,
  onClose,
  onChoose,
  registerHref,
}: {
  rackId: number;
  name: string;
  onClose: () => void;
  onChoose?: () => void;
  registerHref?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const [contents, setContents] = useState<Contents | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    choose.current?.focus(); // the likely next step; Escape still closes
    return () => element.close();
  }, []);

  useEffect(() => {
    let isCurrent = true;
    getJson<Contents>(`/api/racks/${rackId}`).then((read) => {
      if (!isCurrent) return;
      if (read.ok) setContents(read.value);
      else setError(read.message);
    });
    return () => {
      isCurrent = false;
    };
  }, [rackId]);

  const labelled = contents?.products.reduce((sum, { pieces }) => sum + pieces.length, 0) ?? 0;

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
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {contents ? `Área ${contents.area}. ${countPieces(labelled)} con etiqueta.` : "Cargando…"}
            </p>
          </div>
        </div>

        <div className="flex-auto space-y-4 overflow-y-auto p-5">
          {error && <ErrorMessage>{error}</ErrorMessage>}
          {contents && contents.products.length === 0 && (
            <p className="text-gray-600 dark:text-gray-400">Este rack está vacío.</p>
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
                      {pieces.map((id) => (
                        <Link
                          key={id}
                          href={`/p/${id}`}
                          className="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-sm tabular-nums text-sky-800 hover:border-sky-400 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200 dark:hover:border-sky-300"
                        >
                          No. {formatPieceNumber(id)}
                        </Link>
                      ))}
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
              Registrar en {name}
            </button>
          )}
          {registerHref && (
            <Link href={registerHref} className="btn btn-primary btn-md">
              Registrar en {name}
            </Link>
          )}
        </div>
      </div>
    </dialog>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import { formatPieceNumber } from "@/app/lib/pieces/labels";
import { formatDate } from "@/app/lib/pieces/text";
import type { StockPiece } from "@/types/pieces";
import { CorrectProduct } from "./CorrectProduct";
import { ErrorMessage } from "./ErrorMessage";
import { ReprintButton } from "./ReprintButton";

export type ListedLabel = Pick<StockPiece, "id" | "etiquetado" | "product_code_id" | "status" | "ubicacion" | "created_at">;

const secondary = "btn btn-md border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white";

/** One label: what it is and where, and what can be done with it. */
export function LabelDialog({ label, onClose }: { label: ListedLabel; onClose: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [isCorrecting, setIsCorrecting] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const number = `No. ${formatPieceNumber(label.id)}`;
  const isFree = label.status === "printed";

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, []);

  const handleCancel = async () => {
    if (!confirm(`¿Cancelar la etiqueta ${number}? Ya no se podrá usar.`)) return;
    setIsWorking(true);
    setError(null);
    const saved = await postJson(`/api/labels/${label.id}/cancel`, { scan_id: crypto.randomUUID() });
    setIsWorking(false);
    if (!saved.ok) return setError(saved.message);
    router.refresh();
    onClose();
  };

  // The sticker still shows the old product: print it again right away.
  const handleCorrected = async () => {
    const reprinted = await postJson(`/api/labels/${label.id}/reprint`, { scan_id: crypto.randomUUID() });
    if (!reprinted.ok) {
      setError(`El producto quedó corregido, pero no se pudo abrir la impresión: ${reprinted.message}`);
      router.refresh();
      return;
    }
    router.push(`/etiquetas/imprimir?pieza=${label.id}`);
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="label-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
      className="m-auto w-[min(30rem,calc(100%-1.5rem))] max-h-[90vh] overflow-y-auto rounded-xl border border-gray-200 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-gray-950/60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
    >
      <div className="space-y-5 p-5">
        <div>
          <h2 id="label-dialog-title" className="text-sm font-medium tabular-nums text-gray-500 dark:text-gray-400">
            {number}
          </h2>
          <p className="mt-1 break-words text-2xl font-semibold">{label.etiquetado}</p>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            <span className={isFree ? "text-emerald-700 dark:text-emerald-300" : "text-sky-700 dark:text-sky-300"}>
              {isFree ? "Libre para usar" : `En rack ${label.ubicacion}`}
            </span>
            {" · "}impresa el {formatDate(label.created_at)}
          </p>
        </div>

        {error && <ErrorMessage>{error}</ErrorMessage>}

        {isCorrecting ? (
          <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-400/40 dark:bg-amber-400/10">
            <p className="text-sm text-amber-900 dark:text-amber-200">
              La etiqueta impresa dice {label.etiquetado}. Al corregirla se abrirá para reimprimirla.
            </p>
            <CorrectProduct piece={label} onCorrected={handleCorrected} />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <ReprintButton pieceId={label.id} className={secondary} />
            <button type="button" onClick={() => setIsCorrecting(true)} className={secondary}>
              Corregir producto
            </button>
            {isFree && (
              <button
                type="button"
                onClick={handleCancel}
                disabled={isWorking}
                className="btn btn-md border border-gray-300 text-red-600 dark:border-gray-600 dark:text-red-400"
              >
                Cancelar etiqueta
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-gray-200 pt-4 dark:border-gray-700">
          <Link href={`/p/${label.id}`} className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400">
            Ver historial
          </Link>
          <button type="button" onClick={onClose} className={secondary}>
            Cerrar
          </button>
        </div>
      </div>
    </dialog>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatPieceNumber } from "@/app/lib/pieces/labels";
import { formatDate } from "@/app/lib/pieces/text";
import type { StockPiece } from "@/types/pieces";
import { useInventoryTrust } from "@/components/access/InventoryGuard";
import { CancelLabel } from "./CancelLabel";
import { CorrectionPanel } from "./CorrectionPanel";
import { ReprintButton } from "./ReprintButton";
import { LabelQrPreview } from "./LabelQrPreview";

export type ListedLabel = Pick<
  StockPiece,
  "id" | "etiquetado" | "product_code_id" | "status" | "ubicacion" | "holder" | "created_at"
>;

const secondary = "btn btn-md btn-secondary";

/** One label: what it is and where, and what can be done with it. */
export function LabelDialog({ label, onClose }: { label: ListedLabel; onClose: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [isCorrecting, setIsCorrecting] = useState(false);
  const number = `No. ${formatPieceNumber(label.id)}`;
  const isFree = label.status === "printed";
  const isTrusted = useInventoryTrust();

  // Closed while the page is hidden: an invisible window would still hold the
  // focus, over the message that says what to do. It comes back as it was.
  useEffect(() => {
    if (!isTrusted) return;
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, [isTrusted]);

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
              {isFree ? "Libre para usar" : label.holder ? `En mano de ${label.holder}` : `En rack ${label.ubicacion}`}
            </span>
            {" · "}impresa el {formatDate(label.created_at)}
          </p>
        </div>

        {!isCorrecting && <LabelQrPreview pieceId={label.id} />}

        {isCorrecting ? (
          <CorrectionPanel piece={label} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <ReprintButton pieceId={label.id} className={secondary} />
            <button type="button" onClick={() => setIsCorrecting(true)} className={secondary}>
              Corregir producto
            </button>
            {isFree && (
              <CancelLabel
                pieceId={label.id}
                onCancelled={() => {
                  router.refresh();
                  onClose();
                }}
              />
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

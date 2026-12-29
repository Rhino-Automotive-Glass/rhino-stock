"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import type { StockPiece } from "@/types/pieces";
import { CorrectProduct } from "./CorrectProduct";
import { ErrorMessage } from "./ErrorMessage";

/** The label to correct. Without its product for who may not see the inventory. */
export type LabelToCorrect = Pick<StockPiece, "id"> & {
  [field in "etiquetado" | "product_code_id"]: string | null;
};

/**
 * Corrects the product, then opens the label to print it again: the sticker
 * still shows the old product.
 */
export function CorrectionPanel({ piece }: { piece: LabelToCorrect }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  const handleCorrected = async () => {
    const reprinted = await postJson(`/api/labels/${piece.id}/reprint`, { scan_id: crypto.randomUUID() });
    if (!reprinted.ok) {
      setError(`El producto quedó corregido, pero no se pudo abrir la impresión: ${reprinted.message}`);
      router.refresh();
      return;
    }
    router.push(`/etiquetas/imprimir?pieza=${piece.id}`);
  };

  return (
    <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-400/40 dark:bg-amber-400/10">
      <p className="text-sm text-amber-900 dark:text-amber-200">
        {piece.etiquetado !== null && `La etiqueta impresa dice ${piece.etiquetado}. `}Al corregirla se abrirá para
        reimprimirla.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <CorrectProduct piece={piece} onCorrected={handleCorrected} />
    </div>
  );
}

/** "Corregir producto", which opens the panel. */
export function PieceCorrection({ piece }: { piece: LabelToCorrect }) {
  const [isOpen, setIsOpen] = useState(false);
  return isOpen ? (
    <div className="w-full">
      <CorrectionPanel piece={piece} />
    </div>
  ) : (
    <button
      type="button"
      onClick={() => setIsOpen(true)}
      className="btn btn-md border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
    >
      Corregir producto
    </button>
  );
}

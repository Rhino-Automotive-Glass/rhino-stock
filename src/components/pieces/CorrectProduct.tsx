"use client";

import { useCallback, useId, useRef, useState } from "react";
import { EtiquetadoSearch } from "@/components/inventory/EtiquetadoSearch";
import { postJson } from "@/app/lib/pieces/client";
import type { StockPiece } from "@/types/pieces";
import { ErrorMessage } from "./ErrorMessage";

/**
 * Picks the right product for a label printed for the wrong one. Sent twice
 * (double tap, lost answer) it is the same correction.
 */
export function CorrectProduct({
  piece,
  submitLabel = (code) => `Corregir a ${code}`,
  onCorrected,
}: {
  piece: Pick<StockPiece, "id" | "etiquetado" | "product_code_id">;
  submitLabel?: (code: string) => string;
  onCorrected: (piece: StockPiece) => void | Promise<void>;
}) {
  const inputId = useId();
  const [code, setCode] = useState("");
  const [product, setProduct] = useState<{ id: string; code: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef({ key: "", id: "" });

  const handleCodeChange = useCallback((value: string) => {
    setCode(value);
    setProduct(null);
  }, []);

  const isSame = product !== null && product.id === piece.product_code_id;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!product || isSame || isSaving) return;

    const key = `${piece.id} ${product.id}`;
    if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };

    setIsSaving(true);
    setError(null);
    const saved = await postJson<{ piece: StockPiece }>(`/api/labels/${piece.id}/correct`, {
      product_code_id: product.id,
      scan_id: request.current.id,
    });
    if (!saved.ok) {
      setIsSaving(false);
      setError(saved.message);
      return;
    }
    await onCorrected(saved.value.piece);
    setIsSaving(false);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="space-y-2">
        <label htmlFor={inputId} className="block text-sm font-medium text-gray-700 dark:text-gray-200">
          Producto
        </label>
        <EtiquetadoSearch
          id={inputId}
          name="producto-correcto"
          value={code}
          onChange={handleCodeChange}
          onSelectProduct={setProduct}
          placeholder="El producto correcto"
        />
        <p className={`text-xs ${isSame ? "text-amber-700 dark:text-amber-300" : "text-gray-500 dark:text-gray-400"}`}>
          {isSame ? "Ya es ese producto." : "Escribe el código y elige el producto de la lista"}
        </p>
      </div>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <button type="submit" disabled={!product || isSame || isSaving} className="btn btn-primary btn-md w-full">
        {isSaving ? "Corrigiendo…" : product ? submitLabel(product.code) : "Elige el producto correcto"}
      </button>
    </form>
  );
}

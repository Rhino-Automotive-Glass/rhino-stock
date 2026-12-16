"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { EtiquetadoSearch } from "@/components/inventory/EtiquetadoSearch";
import { postJson } from "@/app/lib/pieces/client";
import type { StockPiece } from "@/types/pieces";
import { ErrorMessage } from "./ErrorMessage";

/**
 * A piece without a label: choose its product, and its label is printed for it,
 * already in the rack. The print page comes back here with the same rack.
 */
export function NewPiece({ rack }: { rack: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [product, setProduct] = useState<{ id: string; code: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sent twice (a double tap, an answer that got lost) it is the same piece.
  // Another product or rack is another piece.
  const request = useRef({ key: "", id: "" });

  const handleCodeChange = useCallback((value: string) => {
    setCode(value);
    setProduct(null);
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!product || isSaving) return;

    const key = `${product.id} ${rack}`;
    if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };

    setIsSaving(true);
    setError(null);
    const saved = await postJson<{ piece: StockPiece }>("/api/pieces/register", {
      product_code_id: product.id,
      rack,
      request_id: request.current.id,
    });

    if (!saved.ok) {
      setIsSaving(false);
      setError(saved.message);
      return;
    }

    request.current = { key: "", id: "" };
    router.push(`/etiquetas/imprimir?pieza=${saved.value.piece.id}&rack=${encodeURIComponent(rack)}`);
  };

  return (
    <form onSubmit={handleSubmit} aria-labelledby="pieza-nueva" className="card p-5 space-y-4">
      <div>
        <h3 id="pieza-nueva" className="font-semibold text-gray-900 dark:text-white">
          Pieza nueva
        </h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Se imprime su etiqueta y queda registrada en {rack}.
        </p>
      </div>
      <div className="space-y-2">
        <label htmlFor="producto" className="block text-sm font-medium text-gray-700 dark:text-gray-200">
          Producto
        </label>
        <EtiquetadoSearch
          id="producto"
          name="producto"
          value={code}
          onChange={handleCodeChange}
          onSelectProduct={setProduct}
          placeholder="Ej: RQ00003GT"
        />
        <p className="text-xs text-gray-500 dark:text-gray-400">Escribe el código y elige el producto de la lista</p>
      </div>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <button type="submit" disabled={!product || isSaving} className="btn btn-primary btn-md w-full">
        {isSaving ? "Registrando…" : "Registrar e imprimir etiqueta"}
      </button>
    </form>
  );
}

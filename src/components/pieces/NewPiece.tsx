"use client";

import { useCallback, useState } from "react";
import { usePrintOrder } from "./usePrintOrder";
import { EtiquetadoSearch } from "@/components/inventory/EtiquetadoSearch";
import { ErrorMessage } from "./ErrorMessage";

/**
 * A piece without a label: choose its product, and its label is printed for it,
 * already in the rack. The print page comes back here with the same rack.
 */
export function NewPiece({ rack, userId }: { rack: string; userId: string }) {
  const { submit, recovery, busy, error } = usePrintOrder(userId, rack);
  const [code, setCode] = useState("");
  const [product, setProduct] = useState<{ id: string; code: string } | null>(null);

  const handleCodeChange = useCallback((value: string) => {
    setCode(value);
    setProduct(null);
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (product) await submit(product, 1);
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
      {recovery}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <button type="submit" disabled={!product || busy} className="btn btn-primary btn-md w-full">
        {busy ? "Registrando…" : "Registrar e imprimir etiqueta"}
      </button>
    </form>
  );
}

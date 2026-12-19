"use client";

import { useCallback, useState } from "react";
import { usePrintOrder } from "./usePrintOrder";
import { EtiquetadoSearch } from "@/components/inventory/EtiquetadoSearch";
import { ErrorMessage } from "./ErrorMessage";

export function LabelForm({ userId }: { userId: string }) {
  const { submit, recovery, busy, error } = usePrintOrder(userId, null);
  const [code, setCode] = useState("");
  const [product, setProduct] = useState<{ id: string; code: string } | null>(null);
  const [quantity, setQuantity] = useState("1");

  const handleCodeChange = useCallback((value: string) => {
    setCode(value);
    setProduct(null);
  }, []);

  const pieces = Number(quantity);
  const isValid = product !== null && Number.isInteger(pieces) && pieces >= 1 && pieces <= 100;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (product && isValid) await submit(product, pieces);
  };

  return (
    <form onSubmit={handleSubmit} aria-labelledby="imprimir-titulo" className="space-y-3">
      <h3 id="imprimir-titulo" className="font-semibold text-gray-900 dark:text-white">
        Imprimir etiquetas nuevas
      </h3>
      {recovery}
      {error && <ErrorMessage>{error}</ErrorMessage>}

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_auto] sm:items-end">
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
        </div>

        <div className="space-y-2">
          <label htmlFor="cantidad" className="block text-sm font-medium text-gray-700 dark:text-gray-200">
            Cantidad
          </label>
          <input
            type="number"
            id="cantidad"
            name="cantidad"
            inputMode="numeric"
            min="1"
            max="100"
            step="1"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            className="input-base"
          />
        </div>

        <button type="submit" disabled={!isValid || busy} className="btn btn-primary btn-md w-full sm:w-auto">
          {busy ? "Creando etiquetas..." : "Imprimir"}
        </button>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Elige el producto de la lista. Una etiqueta por pieza, de 1 a 100.
      </p>
    </form>
  );
}

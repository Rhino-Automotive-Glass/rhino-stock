"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePrintOrder } from "./usePrintOrder";
import { EtiquetadoSearch } from "@/components/inventory/EtiquetadoSearch";
import { ErrorMessage } from "./ErrorMessage";

export function PrintLabelsButton({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" className="btn btn-md btn-primary" onClick={() => setOpen(true)}>
        Imprimir etiquetas nuevas
      </button>
      {open && <LabelForm userId={userId} onClose={() => setOpen(false)} />}
    </>
  );
}

function LabelForm({ userId, onClose }: { userId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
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
    <dialog
      ref={dialog}
      aria-labelledby="imprimir-titulo"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (!busy && event.target === dialog.current) onClose();
      }}
      className="m-auto max-h-[90dvh] w-[min(30rem,calc(100%-1.5rem))] overflow-y-auto rounded-xl border border-gray-200 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-gray-950/60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5 md:p-6">
        <h2 id="imprimir-titulo" className="text-lg font-semibold text-gray-900 dark:text-white">
          Imprimir etiquetas nuevas
        </h2>
        {recovery}
        {error && <ErrorMessage>{error}</ErrorMessage>}

        <div className="space-y-4">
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
              inlineResults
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
              className="input-base max-w-32"
            />
          </div>
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Elige el producto de la lista. Una etiqueta por pieza, de 1 a 100.
        </p>
        <div className="flex flex-wrap justify-end gap-2 border-t border-gray-200 pt-4 dark:border-gray-700">
          <button type="button" disabled={busy} onClick={onClose} className="btn btn-md btn-secondary">
            Cerrar
          </button>
          <button type="submit" disabled={!isValid || busy} className="btn btn-primary btn-md">
            {busy ? "Creando etiquetas..." : "Imprimir"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

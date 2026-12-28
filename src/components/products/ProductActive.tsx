"use client";

import { useState } from "react";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import type { Product, ProductSaved } from "@/types/products";
import { ProductDialog, secondaryButton } from "./ProductDialog";
import { ProductText } from "./ProductText";
import { describeRetry, useProductSave } from "./useProductSave";

/** Asks before deactivating a product, or activating it again, and says what that does. */
export function ProductActive({
  product: opened,
  userId,
  isHidden,
  onSaved,
  onLocked,
  onClose,
}: {
  product: Product;
  userId: string;
  isHidden: boolean;
  onSaved: (saved: ProductSaved) => void;
  onLocked: (message: string) => void;
  /** `isOutdated`: the catalog may no longer be what it shows. */
  onClose: (isOutdated: boolean) => void;
}) {
  const [product, setProduct] = useState(opened);
  const [wasStale, setWasStale] = useState(false);
  const { save, isSaving, problem, clearProblem } = useProductSave(userId, onLocked);
  const willBeActive = !opened.active;
  const verb = willBeActive ? "Reactivar" : "Desactivar";

  if (problem?.kind === "stale") {
    setProduct(problem.current);
    setWasStale(true);
    clearProblem();
  }

  const close = () => {
    if (!isSaving) onClose(wasStale || problem !== null);
  };

  const handleConfirm = async () => {
    const saved = await save("POST", `/api/products/${product.id}/active`, {
      version: product.version,
      active: willBeActive,
    });
    if (saved) onSaved(saved);
  };

  return (
    <ProductDialog title={`${verb} producto`} isHidden={isHidden} onClose={close}>
      <div>
        <p className="text-xl font-semibold"><ProductText text={product.sku} /></p>
        <p className="mt-1 text-gray-600 dark:text-gray-300"><ProductText text={product.name} empty="Sin nombre" /></p>
      </div>
      {wasStale && (
        <ErrorMessage>
          Alguien cambió este producto después de que lo abriste. No se guardó nada. Arriba están sus datos de ahora
          {product.active === willBeActive ? `, y ya está ${willBeActive ? "activo" : "inactivo"}.` : "."}
        </ErrorMessage>
      )}
      {problem && problem.kind !== "stale" && (
        <ErrorMessage>{problem.kind === "retry" ? describeRetry(problem.message) : problem.message}</ErrorMessage>
      )}
      <ul className="list-inside list-disc space-y-1 text-gray-700 dark:text-gray-200">
        {willBeActive ? (
          <li>Se podrá elegir otra vez al imprimir etiquetas, registrar piezas y corregir productos.</li>
        ) : (
          <>
            <li>Ya no se podrá elegir al imprimir etiquetas, registrar piezas ni corregir productos.</li>
            <li>Sus etiquetas ya impresas, sus piezas y su historial siguen funcionando igual.</li>
            <li>Puedes reactivarlo cuando quieras.</li>
          </>
        )}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={close} aria-disabled={isSaving} className={secondaryButton}>
          {product.active === willBeActive ? "Cerrar" : "Cancelar"}
        </button>
        {product.active !== willBeActive && (
          <button type="button" onClick={handleConfirm} aria-disabled={isSaving} className="btn btn-primary btn-md">
            {isSaving ? "Guardando…" : problem?.kind === "retry" ? "Reintentar" : verb}
          </button>
        )}
      </div>
    </ProductDialog>
  );
}

"use client";

import { useState } from "react";
import { postJson } from "@/app/lib/pieces/client";
import { describeNumber } from "@/app/lib/pieces/text";
import { ErrorMessage } from "./ErrorMessage";

/** "Cancelar etiqueta", for a label that no piece has. The database refuses it for any other. */
export function CancelLabel({ pieceId, onCancelled }: { pieceId: number; onCancelled?: () => void }) {
  const [isWorking, setIsWorking] = useState(false);
  const [isCancelled, setIsCancelled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCancel = async () => {
    if (!confirm(`¿Cancelar la etiqueta ${describeNumber(pieceId)}? Ya no se podrá usar.`)) return;
    setIsWorking(true);
    setError(null);
    const saved = await postJson(`/api/labels/${pieceId}/cancel`, { scan_id: crypto.randomUUID() });
    setIsWorking(false);
    if (!saved.ok) return setError(saved.message);
    setIsCancelled(true);
    onCancelled?.();
  };

  if (isCancelled) return <p role="status">Etiqueta cancelada</p>;
  return (
    <>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <button
        type="button"
        onClick={handleCancel}
        disabled={isWorking}
        className="btn btn-md border border-gray-300 text-red-600 dark:border-gray-600 dark:text-red-400"
      >
        Cancelar etiqueta
      </button>
    </>
  );
}

"use client";

import { useState } from "react";
import { parseTypedPiece } from "@/app/lib/pieces/labels";

/** For a label the camera cannot read. */
export function TypedPiece({
  onScan,
  disabled = false,
}: {
  onScan: (pieceId: number) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState("");
  const [isInvalid, setIsInvalid] = useState(false);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const pieceId = parseTypedPiece(text);
    setIsInvalid(pieceId === null);
    if (pieceId === null) return;
    setText("");
    onScan(pieceId);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <label htmlFor="numero" className="block text-sm font-medium text-gray-700 dark:text-gray-200">
        Número de la etiqueta
      </label>
      <div className="flex gap-2">
        <input
          id="numero"
          inputMode="numeric"
          autoComplete="off"
          value={text}
          onChange={(event) => { setText(event.target.value); setIsInvalid(false); }}
          placeholder="000123"
          aria-invalid={isInvalid}
          aria-describedby={isInvalid ? "numero-error" : undefined}
          disabled={disabled}
          className="input-base min-w-0"
        />
        <button
          type="submit"
          disabled={disabled}
          className="btn btn-md border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
        >
          Agregar
        </button>
      </div>
      {isInvalid && (
        <p id="numero-error" role="alert" className="text-sm text-red-600 dark:text-red-400">
          Escribe solo el número, por ejemplo 000123
        </p>
      )}
    </form>
  );
}

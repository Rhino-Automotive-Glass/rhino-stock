"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import { formatPieceNumber } from "@/app/lib/pieces/labels";
import { formatDate } from "@/app/lib/pieces/text";
import type { StockPiece } from "@/types/pieces";
import { ErrorMessage } from "./ErrorMessage";

export function UnscannedLabels({
  pieces,
  total,
  scanLink,
}: {
  pieces: StockPiece[];
  total: number;
  scanLink: React.ReactNode;
}) {
  const router = useRouter();
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCancel = async (id: number) => {
    if (!confirm(`¿Cancelar la etiqueta No. ${formatPieceNumber(id)}? Ya no se podrá usar.`)) return;

    setCancellingId(id);
    setError(null);
    const saved = await postJson(`/api/labels/${id}/cancel`, { scan_id: crypto.randomUUID() });
    setCancellingId(null);

    if (!saved.ok) setError(saved.message);
    router.refresh();
  };

  return (
    <section aria-labelledby="sin-escanear" className="card p-6 md:p-8">
      <h3 id="sin-escanear" className="text-lg font-semibold text-gray-900 dark:text-white">
        Impresas sin escanear
      </h3>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        {total === 0
          ? "Todas las etiquetas impresas ya se escanearon."
          : `${total} ${total === 1 ? "pieza" : "piezas"} con etiqueta que todavía no llegan a un rack`}
        {total > pieces.length && `. Se muestran las ${pieces.length} más recientes.`}
      </p>

      {total > 0 && <div className="mt-4">{scanLink}</div>}

      {error && <div className="mt-4"><ErrorMessage>{error}</ErrorMessage></div>}

      <ul className="mt-4 divide-y divide-gray-200 dark:divide-gray-700">
        {pieces.map((piece) => (
          <li key={piece.id} className="py-3 flex items-center justify-between gap-4">
            <Link href={`/p/${piece.id}`} className="min-w-0">
              <span className="block font-medium text-gray-900 dark:text-white truncate">{piece.etiquetado}</span>
              <span className="block text-sm text-gray-500 dark:text-gray-400">
                No. {formatPieceNumber(piece.id)} · {formatDate(piece.created_at)}
              </span>
            </Link>
            <button
              type="button"
              onClick={() => handleCancel(piece.id)}
              disabled={cancellingId !== null}
              aria-label={`Cancelar etiqueta ${formatPieceNumber(piece.id)}`}
              className="btn px-3 py-2 text-sm text-red-600 dark:text-red-400 border border-gray-200 dark:border-gray-700"
            >
              Cancelar
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

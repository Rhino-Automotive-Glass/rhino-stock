"use client";

import { useEffect, useState } from "react";
import { installation } from "@/app/lib/deployment";
import { formatPieceNumber } from "@/app/lib/pieces/labels";
import { labelSvg } from "@/app/lib/pieces/label-svg";
import { ErrorMessage } from "./ErrorMessage";

/** Generate only the selected label, without a network request or reprint event. */
export function LabelQrPreview({ pieceId }: { pieceId: number }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function generate() {
      try {
        const code = await labelSvg(pieceId, installation);
        if (active) setSvg(code);
      } catch {
        if (active) setFailed(true);
      }
    }
    void generate();
    return () => { active = false; };
  }, [pieceId]);

  if (failed) return <ErrorMessage>No se pudo mostrar el código QR. Cierra la etiqueta y vuelve a abrirla.</ErrorMessage>;

  return (
    <div className="flex justify-center rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/40">
      {svg ? (
        <div
          role="img"
          aria-label={`Código QR de la etiqueta No. ${formatPieceNumber(pieceId)}`}
          className="aspect-square w-full max-w-56 rounded-md bg-white [&>svg]:block [&>svg]:h-full [&>svg]:w-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div role="status" className="flex aspect-square w-full max-w-56 items-center justify-center text-sm text-gray-600 dark:text-gray-300">
          Cargando código QR...
        </div>
      )}
    </div>
  );
}

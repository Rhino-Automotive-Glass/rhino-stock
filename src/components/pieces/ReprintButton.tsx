"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import { ErrorMessage } from "./ErrorMessage";

export function ReprintButton({ pieceId }: { pieceId: number }) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleReprint = async () => {
    setIsSaving(true);
    setError(null);
    const saved = await postJson(`/api/labels/${pieceId}/reprint`, { scan_id: crypto.randomUUID() });

    if (saved.ok) {
      router.push(`/etiquetas/imprimir?pieza=${pieceId}`);
    } else {
      setIsSaving(false);
      setError(saved.message);
    }
  };

  return (
    <div className="space-y-4">
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <button type="button" onClick={handleReprint} disabled={isSaving} className="btn btn-primary btn-md">
        Reimprimir
      </button>
    </div>
  );
}

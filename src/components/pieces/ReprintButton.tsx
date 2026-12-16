"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import { ErrorMessage } from "./ErrorMessage";

/** Records the reprint, then opens the print page. With `rack`, it comes back to that rack in Racks. */
export function ReprintButton({
  pieceId,
  rack,
  className = "btn btn-primary btn-md",
}: {
  pieceId: number;
  rack?: string;
  className?: string;
}) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleReprint = async () => {
    setIsSaving(true);
    setError(null);
    const saved = await postJson(`/api/labels/${pieceId}/reprint`, { scan_id: crypto.randomUUID() });

    if (saved.ok) {
      router.push(`/etiquetas/imprimir?pieza=${pieceId}${rack ? `&rack=${encodeURIComponent(rack)}` : ""}`);
    } else {
      setIsSaving(false);
      setError(saved.message);
    }
  };

  return (
    <>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <button type="button" onClick={handleReprint} disabled={isSaving} className={className}>
        Reimprimir
      </button>
    </>
  );
}

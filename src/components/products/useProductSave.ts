import { useRef, useState } from "react";
import { sendJson } from "@/app/lib/pieces/client";
import { readProblem, type ProductProblem } from "@/app/lib/products/client";
import type { ProductSaved } from "@/types/products";

/**
 * Sends one change of the catalog at a time. The request id is made when the
 * person presses the button and stays the same while the change is the same
 * and nobody knows if it was saved, so trying again never does it twice.
 */
export function useProductSave(userId: string, onLocked: (message: string) => void) {
  const request = useRef({ change: "", id: "" });
  const isBusy = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<ProductProblem | null>(null);

  /** The answer, or null: `problem` says why, or the catalog is locked. */
  const save = async (method: "POST" | "PATCH", url: string, values: object): Promise<ProductSaved | null> => {
    // A second tap arrives before the screen shows the first one.
    if (isBusy.current) return null;
    isBusy.current = true;

    const change = JSON.stringify([method, url, values]);
    if (request.current.change !== change) request.current = { change, id: crypto.randomUUID() };
    setIsSaving(true);
    setProblem(null);
    const saved = await sendJson<ProductSaved>(method, url, {
      ...values,
      actor_id: userId,
      request_id: request.current.id,
    });
    isBusy.current = false;
    setIsSaving(false);
    if (saved.ok) return saved.value;

    const found = readProblem(saved);
    // A refusal stored nothing: whatever comes next is another action.
    if (found.kind !== "retry") request.current = { change: "", id: "" };
    if (found.kind === "locked") onLocked(found.message);
    else setProblem(found);
    return null;
  };

  return { save, isSaving, problem, clearProblem: () => setProblem(null) };
}

/** What to say when nobody knows if the change was saved. */
export const describeRetry = (message: string) =>
  `${message}. No sabemos si se guardó. Toca «Reintentar»: si ya estaba guardado, no se repite.`;

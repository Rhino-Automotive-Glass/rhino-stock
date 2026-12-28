import { useCallback, useEffect, useRef, useState } from "react";
import { postJson } from "@/app/lib/pieces/client";
import { readProblem, type ProductProblem } from "@/app/lib/products/client";
import {
  afterAnswer, denyPending, readPending, tabStorage, writePending, type PendingImport,
} from "@/app/lib/products/import/pending";
import type { ImportDiscarded, ImportReceipt } from "@/types/products";

/** How a request ended. Null instead: a second tap, or the screen was locked meanwhile. */
type Locked = { kind: "locked"; message: string };
export type Confirmed = { kind: "done"; receipt: ImportReceipt } | Locked | { kind: "problem" } | null;
export type Withdrawn =
  /** Nobody can import it any more. `message`: it was already so, and why. */
  | { kind: "withdrawn"; message?: string }
  /** Too late: this is what it did. */
  | { kind: "done"; receipt: ImportReceipt }
  | Locked
  | { kind: "unknown"; message: string }
  | null;

/**
 * Confirms or withdraws one import at a time, never both at once.
 *
 * The request id of a confirmation is made once per preview and stays, also
 * across a reload, until somebody knows how it ended: asking again gets the
 * first answer, or does it if it never arrived, and never does it twice. A
 * refusal of the first delivery is an answer, and leaves nothing behind.
 */
export function useImportConfirm(userId: string) {
  const isBusy = useRef(false);
  const isDenied = useRef(false);
  const [sending, setSending] = useState<"confirm" | "withdraw" | null>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [problem, setProblem] = useState<ProductProblem | null>(null);

  // After the first drawing: the server knows nothing of this browser's storage.
  useEffect(() => {
    const first = setTimeout(() => {
      const store = tabStorage();
      if (store) setPending(readPending(store, userId));
    });
    return () => clearTimeout(first);
  }, [userId]);

  const keep = (next: PendingImport | null) => {
    const store = tabStorage();
    if (store) writePending(store, next);
    setPending(next);
  };

  /** The screen is locked: nothing without an answer is to be sent again. */
  const deny = useCallback(() => {
    isDenied.current = true;
    const store = tabStorage();
    if (store) denyPending(store, userId);
    setPending((current) => current && { ...current, isDenied: true });
  }, [userId]);

  const start = (kind: "confirm" | "withdraw") => {
    // A second tap arrives before the screen shows the first one.
    if (isBusy.current || isDenied.current) return false;
    isBusy.current = true;
    setSending(kind);
    setProblem(null);
    return true;
  };
  const end = () => {
    isBusy.current = false;
    setSending(null);
  };

  /** Of a preview, or again of the one without an answer. */
  const confirm = async (preview?: { preview_id: string; digest: string }): Promise<Confirmed> => {
    const isAgain = !preview || pending?.previewId === preview.preview_id;
    const sent: PendingImport | null = isAgain
      ? pending
      : { userId, requestId: crypto.randomUUID(), previewId: preview.preview_id, digest: preview.digest };
    if (!sent || sent.isDenied || !start("confirm")) return null;

    keep(sent);
    const saved = await postJson<ImportReceipt>("/api/products/import/confirm", {
      actor_id: userId,
      request_id: sent.requestId,
      preview_id: sent.previewId,
      digest: sent.digest,
    });
    const next = afterAnswer(sent, !isAgain, saved);
    end();
    // Locked meanwhile: nobody can see this answer. What it did, or may still do, is asked later.
    if (isDenied.current) {
      if (next || saved.ok) keep({ ...sent, isDenied: true });
      else keep(null);
      return null;
    }
    keep(next);
    if (saved.ok) return { kind: "done", receipt: saved.value };
    const found = readProblem(saved);
    if (found.kind === "locked") return found;
    // Whatever it says, nobody knows yet: the same request again.
    setProblem(next ? { kind: "retry", message: found.message } : found);
    return { kind: "problem" };
  };

  /** Asks the server to forget a preview, so that nobody can confirm it. It never imports. */
  const withdraw = async (previewId: string): Promise<Withdrawn> => {
    if (!start("withdraw")) return null;
    const saved = await postJson<ImportDiscarded>("/api/products/import/discard", {
      actor_id: userId,
      preview_id: previewId,
    });
    end();
    if (isDenied.current) return null;
    // Only one import is remembered. If it is this one, now somebody knows how it ended.
    const settle = () => pending?.previewId === previewId && keep(null);
    if (saved.ok) {
      settle();
      return saved.value.result === "confirmed"
        ? { kind: "done", receipt: saved.value.receipt }
        : { kind: "withdrawn" };
    }
    const found = readProblem(saved);
    if (found.kind === "locked") return found;
    if (found.kind === "review") {
      settle();
      return { kind: "withdrawn", message: found.message };
    }
    return { kind: "unknown", message: found.message };
  };

  return { confirm, withdraw, deny, sending, pending, problem, clearProblem: () => setProblem(null) };
}

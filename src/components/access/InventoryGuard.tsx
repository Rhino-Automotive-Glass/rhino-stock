"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { getJson } from "@/app/lib/pieces/client";
import { isSameAccess, type InventoryAccess } from "@/app/lib/auth/inventory-access";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";

/** Only `ok` may show inventory. `unsure`: nobody could tell; the others: it is not this session's. */
type Trust = "ok" | "checking" | "unsure" | "signed-out" | "other-account";

/**
 * Every page this browser tab was given. Next.js keeps the pages it leaves and
 * brings the same object with Back: old, perhaps from before a permission changed.
 */
const shown = new WeakSet<InventoryAccess>();

const Guard = createContext<{ isTrusted: boolean; check: () => void }>({ isTrusted: true, check: () => {} });

/** Whether the inventory that the page already has may be on the screen now. */
export const useInventoryTrust = () => useContext(Guard).isTrusted;

/**
 * Asks whether this page is still for this person. For a read that the server
 * refused: the permission may have changed with the page in use.
 */
export const useInventoryCheck = () => useContext(Guard).check;

/**
 * Inventory inside a page that keeps working without it. Hidden, not removed:
 * nothing moves, and it is there again when the answer comes.
 */
export function Inventory({
  as: Tag = "div",
  className = "",
  children,
}: {
  /** "span" inside a sentence. */
  as?: "div" | "span";
  className?: string;
  children: React.ReactNode;
}) {
  return <Tag className={useInventoryTrust() ? className : `invisible ${className}`}>{children}</Tag>;
}

/**
 * For the pages with inventory. A page stays open while an administrator takes
 * the permission away, and phones are shared. Leaving the page hides its
 * inventory; coming back (another tab, Back, a phone that wakes up) asks the
 * server first. The same person with the same permission sees it again; when
 * something changed, the page is made again, and the server decides what it has.
 * If nobody can tell (no connection) it stays hidden, and is not lost.
 *
 * `hides`:
 *   - "all": the whole content is inventory.
 *   - "parts": the page works without it (scanning, by number); its parts use
 *     `Inventory` or `useInventoryTrust`.
 *   - "nothing": labels being printed. Printing hides the page too, and paper
 *     must not come out blank. The page is only made again if something changed.
 */
export function InventoryGuard({
  access,
  hides = "all",
  children,
}: {
  /** What the server made this page for. */
  access: InventoryAccess;
  hides?: "all" | "parts" | "nothing";
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [made, setMade] = useState(access);
  const [trust, setTrust] = useState<Trust>(() => (shown.has(access) ? "checking" : "ok"));
  // Only the last question counts: an earlier answer may be about an earlier session.
  const question = useRef(0);

  // The server has just made the page again: nothing is newer than this.
  if (made !== access) {
    setMade(access);
    setTrust("ok");
  }

  const check = useCallback(async () => {
    const asked = ++question.current;
    const now = await getJson<InventoryAccess>("/api/access");
    if (asked !== question.current) return;
    if (!now.ok) setTrust(now.retry || now.isUnclear ? "unsure" : "signed-out");
    else if (now.value.actor_id !== access.actor_id) setTrust("other-account");
    else if (isSameAccess(now.value, access)) setTrust("ok");
    else {
      setTrust("checking");
      startTransition(() => router.refresh());
    }
  }, [access, router]);

  useEffect(() => {
    const isBack = shown.has(access);
    shown.add(access);
    const hide = () => {
      question.current++;
      // At once: the browser may freeze the page right after this.
      flushSync(() => setTrust("checking"));
    };
    const handleVisibility = () => {
      hide();
      if (document.visibilityState === "visible") check();
    };
    const handleShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      hide();
      check();
    };

    const first = isBack ? setTimeout(check) : undefined;
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener("pageshow", handleShow);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearTimeout(first);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", handleShow);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [access, check]);

  // A page made without inventory has nothing to hide, only something to gain.
  const isTrusted = trust === "ok" || !access.can_view || hides === "nothing";
  const guard = useMemo(() => ({ isTrusted, check }), [isTrusted, check]);
  const checkAgain = () => {
    setTrust("checking");
    check();
  };

  return (
    <Guard.Provider value={guard}>
      {!isTrusted && trust !== "checking" && (
        <div className="mb-6 space-y-4 print:hidden">
          <ErrorMessage>
            {trust === "unsure"
              ? hides === "parts"
                ? "No se pudo comprobar tu acceso al inventario. Revisa la conexión. Mientras tanto puedes seguir trabajando por número."
                : "No se pudo comprobar tu acceso al inventario. Revisa la conexión: lo que estabas viendo sigue aquí."
              : trust === "signed-out"
                ? "Tu sesión terminó. Inicia sesión para volver a ver el inventario."
                : "En este navegador entró otra cuenta. Recarga la página para continuar."}
          </ErrorMessage>
          <button
            type="button"
            onClick={trust === "unsure" ? checkAgain : () => window.location.reload()}
            className="btn btn-md border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
          >
            {trust === "unsure" ? "Reintentar" : "Recargar la página"}
          </button>
        </div>
      )}
      {!isTrusted && trust === "checking" && hides === "all" && (
        <p role="status" className="fixed inset-x-0 top-1/3 z-10 text-center text-gray-600 dark:text-gray-400">
          Comprobando tu acceso…
        </p>
      )}
      {hides === "all" ? <div className={isTrusted ? undefined : "invisible"}>{children}</div> : children}
    </Guard.Provider>
  );
}

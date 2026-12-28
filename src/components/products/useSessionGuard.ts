import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { getJson } from "@/app/lib/pieces/client";

const SESSION_GONE =
  "En este navegador se cerró tu sesión o entró otra cuenta. Quitamos el catálogo y lo que no habías guardado.";

/** `checking` and `unsure`: nothing of the catalog may be on the screen. */
type Trust = "ok" | "checking" | "unsure";

/**
 * Phones and computers are shared, and the session is the browser's: it can
 * change in another tab while this one still holds a catalog and a form.
 * Leaving the page hides both, and coming back asks whose session it is before
 * showing them. Another one, or one without the permission: `onLocked`. If
 * nobody can tell (no connection), they stay hidden, and are not lost.
 *
 * `isFresh`: the server has just sent this catalog for this session. Not so
 * when Back brings one that the browser had kept.
 */
export function useSessionGuard(userId: string, isFresh: boolean, onLocked: (message: string) => void) {
  const [trust, setTrust] = useState<Trust>(isFresh ? "ok" : "checking");
  // Only the last question counts: an earlier answer may be about an earlier session.
  const question = useRef(0);

  const check = useCallback(async () => {
    const asked = ++question.current;
    const saved = await getJson<{ actor_id: string }>("/api/products/access");
    if (asked !== question.current) return;
    if (saved.ok && saved.value.actor_id === userId) setTrust("ok");
    else if (saved.ok) onLocked(SESSION_GONE);
    else if (saved.retry) setTrust("unsure");
    else onLocked(saved.body === undefined ? SESSION_GONE : saved.message);
  }, [userId, onLocked]);

  useEffect(() => {
    const hide = () => {
      question.current++;
      // At once: the browser may freeze the page right after this.
      flushSync(() => setTrust("checking"));
    };
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") hide();
      else check();
    };
    const handleShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      hide();
      check();
    };

    const first = isFresh ? undefined : setTimeout(check);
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
    // Only how it started matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check]);

  return {
    trust,
    checkAgain: () => {
      setTrust("checking");
      check();
    },
  };
}

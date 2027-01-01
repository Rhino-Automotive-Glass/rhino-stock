import { useEffect } from "react";

/**
 * Asks before leaving the page while `active`: by closing it, by a link or by
 * signing out (`data-leaves-page`). The Back button does not ask, and iPhones may
 * not ask at all, so this is a reminder: what must not be lost is also stored.
 */
export function useLeaveWarning(active: boolean, question: string) {
  useEffect(() => {
    if (!active) return;

    const handleUnload = (event: BeforeUnloadEvent) => event.preventDefault();

    // Links inside the app change the page without unloading it.
    const handleClick = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.("a[href], [data-leaves-page]");
      if (!link || link.getAttribute("href")?.startsWith("#") || link.getAttribute("target") === "_blank" || confirm(question)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener("beforeunload", handleUnload);
    window.addEventListener("click", handleClick, true);
    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("click", handleClick, true);
    };
  }, [active, question]);
}

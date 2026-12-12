import { useEffect } from "react";

/** Asks before leaving the page while `active`, by closing it or by a link. */
export function useLeaveWarning(active: boolean, question: string) {
  useEffect(() => {
    if (!active) return;

    const handleUnload = (event: BeforeUnloadEvent) => event.preventDefault();

    // Links inside the app change the page without unloading it.
    const handleClick = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.("a[href]");
      if (!link || link.getAttribute("target") === "_blank" || confirm(question)) return;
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

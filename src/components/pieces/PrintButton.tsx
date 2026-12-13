"use client";

import { useEffect, useRef } from "react";

/** Opens the print dialog once when the page loads, and again when pressed. */
export function PrintButton() {
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    window.print();
  }, []);

  return (
    <button type="button" onClick={() => window.print()} className="btn btn-primary btn-md">
      Imprimir
    </button>
  );
}

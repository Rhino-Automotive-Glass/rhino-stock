"use client";

import { useEffect, useRef } from "react";
import { finishPrint } from "./usePrintOrder";

/** Opens the print dialog once when the page loads, and again when pressed. */
export function PrintButton({ userId, batchId }: { userId: string; batchId: string }) {
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    finishPrint(userId, batchId);
    window.print();
  }, [userId, batchId]);

  return (
    <button type="button" onClick={() => window.print()} className="btn btn-primary btn-md">
      Imprimir
    </button>
  );
}

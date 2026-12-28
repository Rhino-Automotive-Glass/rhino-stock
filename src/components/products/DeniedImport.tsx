"use client";

import { useEffect } from "react";
import { denyPending, tabStorage } from "@/app/lib/products/import/pending";

/**
 * On a page that says the permission is not there. Shows nothing: it only
 * marks the import that this tab may still have without an answer, so that it
 * is not sent again when the permission comes back.
 */
export function DeniedImport({ userId }: { userId: string }) {
  useEffect(() => {
    const store = tabStorage();
    if (store) denyPending(store, userId);
  }, [userId]);
  return null;
}

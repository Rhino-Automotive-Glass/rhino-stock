"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

export const secondaryButton =
  "btn btn-md border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white";

/**
 * A window over the catalog. Escape, the Back gesture and a tap outside ask to
 * close it (`onClose` decides); closing gives the focus back to the button that
 * opened it. `isHidden` takes it off the screen without losing what it holds.
 */
export function ProductDialog({
  title,
  isHidden,
  onClose,
  children,
}: {
  title: string;
  isHidden: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focused = useRef<Element | null>(null);

  useEffect(() => {
    const element = dialog.current!;
    if (isHidden) {
      if (element.contains(document.activeElement)) focused.current = document.activeElement;
      element.close();
    } else if (!element.open) {
      element.showModal();
      if (focused.current instanceof HTMLElement) focused.current.focus();
      focused.current = null;
    }
  }, [isHidden]);

  // Before React takes it out of the page: only then the browser gives the focus back.
  useLayoutEffect(() => {
    const element = dialog.current!;
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="product-dialog-title"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        // A second Back gesture closes it without asking: what it holds comes back.
        if (!isHidden && dialog.current?.open === false) dialog.current.showModal();
      }}
      onMouseDown={(event) => {
        if (event.target === dialog.current) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100%-1.5rem))] max-h-[90dvh] overflow-y-auto rounded-xl border border-gray-200 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-gray-950/60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
    >
      <div className="space-y-5 p-5 sm:p-6">
        <h2 id="product-dialog-title" className="text-lg font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

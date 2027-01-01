"use client";

import { useRef, useState } from "react";

type Tab = "pieces" | "manual";
const tabs: { id: Tab; label: string }[] = [
  { id: "pieces", label: "Piezas con QR" },
  { id: "manual", label: "Conteo manual" },
];

export function InventoryTabs({ initial, pieces, manual }: {
  initial: Tab;
  pieces: React.ReactNode;
  manual: React.ReactNode;
}) {
  const [selected, setSelected] = useState<Tab>(initial);
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement>>>({});

  return (
    <>
      <div role="tablist" aria-label="Inventario" className="mb-5 flex gap-1 rounded-lg bg-gray-100 p-1 dark:bg-gray-900/60">
        {tabs.map(({ id, label }, index) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`}
            ref={(button) => { if (button) buttons.current[id] = button; }}
            aria-selected={selected === id} aria-controls={`panel-${id}`}
            tabIndex={selected === id ? 0 : -1}
            onClick={() => setSelected(id)}
            onKeyDown={(event) => {
              const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 :
                event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length :
                event.key === "ArrowRight" ? (index + 1) % tabs.length : null;
              if (next === null) return;
              event.preventDefault();
              const target = tabs[next].id;
              setSelected(target);
              buttons.current[target]?.focus();
            }}
            className={`min-h-11 flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors motion-reduce:transition-none ${selected === id
              ? "bg-white text-blue-700 shadow-sm dark:bg-gray-700 dark:text-blue-200"
              : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"}`}>
            {label}
          </button>
        ))}
      </div>
      {tabs.map(({ id }) => (
        <div key={id} role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={selected !== id}>
          {selected === id && (id === "pieces" ? pieces : manual)}
        </div>
      ))}
    </>
  );
}

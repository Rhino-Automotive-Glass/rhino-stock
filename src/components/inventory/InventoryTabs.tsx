"use client";

import { useState } from "react";

type Tab = "pieces" | "manual";
const tabs: { id: Tab; label: string }[] = [
  { id: "pieces", label: "Piezas con QR" },
  { id: "manual", label: "Conteo manual" },
];

export function InventoryTabs({
  initial,
  pieces,
  manual,
}: {
  initial: Tab;
  pieces: React.ReactNode;
  manual: React.ReactNode;
}) {
  const [selected, setSelected] = useState<Tab>(initial);

  return (
    <>
      <div role="tablist" aria-label="Inventario" className="mb-6 flex border-b border-gray-200 dark:border-gray-700">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={selected === id}
            aria-controls={`panel-${id}`}
            onClick={() => setSelected(id)}
            className={`px-4 py-3 -mb-px border-b-2 font-medium transition-colors ${
              selected === id
                ? "border-blue-600 text-blue-600 dark:text-blue-400"
                : "border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${selected}`} aria-labelledby={`tab-${selected}`}>
        {selected === "pieces" ? pieces : manual}
      </div>
    </>
  );
}

"use client";

import { useId, useRef } from "react";
import { SearchIcon } from "@/components/racks/icons";

export function StockSearch({ query, onChange, placeholder = "Buscar producto o ubicación" }: {
  query: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex w-full items-center gap-2 sm:max-w-md">
      <div className="relative min-w-0 flex-1">
        <label htmlFor={id} className="sr-only">{placeholder}</label>
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
        <input ref={input} id={id} type="search" value={query} onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder} className="input-base min-h-11" style={{ paddingLeft: "2.5rem" }} autoComplete="off" />
      </div>
      {query && <button type="button" onClick={() => { onChange(""); input.current?.focus(); }}
        className="btn min-h-11 px-3 text-sm text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-900/30">Limpiar</button>}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { STATUSES, parseProductFilters, type ProductFilters } from "@/app/lib/products/filters";

/**
 * What to look for and which ones. `onSearch` puts it in the address, so Back
 * and a reload keep it; without JavaScript the form still sends it.
 */
export function ProductSearch({
  filters,
  maxLength,
  onSearch,
}: {
  filters: ProductFilters;
  maxLength: number;
  onSearch: (filters: ProductFilters) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const query = useRef<HTMLInputElement>(null);
  const [estado, setEstado] = useState(filters.estado);
  const [shown, setShown] = useState(filters.estado);
  if (shown !== filters.estado) {
    setShown(filters.estado);
    setEstado(filters.estado);
  }

  // The address changed some other way: Back, "Quitar filtros", another product.
  useEffect(() => {
    query.current!.value = filters.q;
  }, [filters.q]);

  const search = () => {
    const typed = Object.fromEntries([...new FormData(form.current!)].map(([name, value]) => [name, String(value)]));
    onSearch(parseProductFilters(typed));
  };

  return (
    <form
      ref={form}
      role="search"
      aria-label="Buscar productos"
      action="/productos"
      onSubmit={(event) => {
        event.preventDefault();
        search();
      }}
      className="flex w-full flex-wrap gap-2 md:w-auto md:flex-1"
    >
      <div className="flex w-full gap-2 md:max-w-md">
        <label htmlFor="buscar-producto" className="sr-only">
          Código, nombre o código de barras
        </label>
        <input
          ref={query}
          id="buscar-producto"
          name="q"
          type="search"
          defaultValue={filters.q}
          maxLength={maxLength}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Código, nombre o código de barras"
          className="input-base min-w-0 flex-1"
        />
        <button
          type="submit"
          className="btn btn-md border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
        >
          Buscar
        </button>
      </div>
      <fieldset className="flex w-full overflow-hidden rounded-lg border border-gray-300 md:w-auto dark:border-gray-600">
        <legend className="sr-only">Estado</legend>
        {STATUSES.map(({ value, label }) => (
          <label
            key={value}
            className={`flex flex-1 cursor-pointer items-center justify-center whitespace-nowrap border-r border-gray-300 px-4 py-2 text-sm last:border-r-0 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-blue-600 dark:border-gray-600 ${
              estado === value
                ? "bg-blue-600 font-semibold text-white has-[:focus-visible]:outline-white"
                : "bg-white text-gray-700 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
            }`}
          >
            <input
              type="radio"
              name="estado"
              value={value}
              checked={estado === value}
              onChange={() => {
                setEstado(value);
                setTimeout(search);
              }}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </fieldset>
    </form>
  );
}

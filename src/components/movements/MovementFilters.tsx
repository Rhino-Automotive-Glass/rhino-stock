"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ACTION_GROUPS,
  PERIODS,
  filtersToSearch,
  parseFilters,
  type Filters,
  type Period,
} from "@/app/lib/movements/movements";

const control =
  "min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-white";

/**
 * The filters of Movimientos. Each one changes the URL, so a view can be shared;
 * without JavaScript the form still sends them. The page shows the first rows again.
 */
export function MovementFilters({
  filters,
  areas,
  people,
}: {
  filters: Filters;
  areas: { name: string | null; racks: string[] }[];
  people: string[];
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [periodo, setPeriodo] = useState<Period>(filters.periodo);
  const everyone = filters.persona && !people.includes(filters.persona) ? [filters.persona, ...people] : people;
  const racks = areas.flatMap(({ racks }) => racks);

  const go = () => {
    const data = new FormData(form.current!);
    const typed = Object.fromEntries([...data.entries()].map(([name, value]) => [name, String(value)]));
    router.push(`/movimientos${filtersToSearch(parseFilters(typed), { antes: null })}`);
  };

  return (
    <form
      ref={form}
      role="search"
      aria-label="Filtrar movimientos"
      action="/movimientos"
      onSubmit={(event) => {
        event.preventDefault();
        go();
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <fieldset className="flex w-full overflow-hidden rounded-lg border border-gray-300 sm:w-auto dark:border-gray-600">
        <legend className="sr-only">Periodo</legend>
        {PERIODS.map(({ value, label }) => (
          <label
            key={value}
            className={`flex-1 min-h-11 flex items-center justify-center cursor-pointer whitespace-nowrap border-r border-gray-300 px-1.5 py-2 sm:px-3 text-center text-sm last:border-r-0 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-600 dark:border-gray-600 ${
              periodo === value
                ? "bg-blue-600 font-semibold text-white"
                : "bg-white text-gray-700 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
            }`}
          >
            <input
              type="radio"
              name="periodo"
              value={value}
              checked={periodo === value}
              onChange={() => {
                setPeriodo(value);
                // "Fechas" waits for the dates.
                if (value !== "fechas") setTimeout(go);
              }}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </fieldset>

      {periodo === "fechas" && (
        <div className="flex w-full gap-2 sm:w-auto">
          <label className="flex min-w-0 flex-1 flex-col text-xs text-gray-600 dark:text-gray-400">
            Desde
            <input type="date" name="desde" defaultValue={filters.desde ?? ""} onChange={go} className={control} />
          </label>
          <label className="flex min-w-0 flex-1 flex-col text-xs text-gray-600 dark:text-gray-400">
            Hasta
            <input type="date" name="hasta" defaultValue={filters.hasta ?? ""} onChange={go} className={control} />
          </label>
        </div>
      )}

      <Choice label="Acción" name="accion" value={filters.accion} all="Acción: todas" onChange={go}>
        {Object.entries(ACTION_GROUPS).map(([value, { label }]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Choice>
      <Choice label="Área" name="area" value={filters.area} all="Área: todas" onChange={go}>
        {areas.map(({ name }) => name && (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </Choice>
      <Choice label="Rack" name="rack" value={filters.rack} all="Rack: todos" onChange={go}>
        {filters.rack && !racks.includes(filters.rack) && <option value={filters.rack}>{filters.rack}</option>}
        {areas
          .filter(({ racks }) => racks.length > 0)
          .map(({ name, racks }) => (
            <optgroup key={name ?? ""} label={name ? `Área ${name}` : "Área desconocida"}>
              {racks.map((rack) => (
                <option key={rack} value={rack}>
                  {rack}
                </option>
              ))}
            </optgroup>
          ))}
      </Choice>
      <Choice label="Persona" name="persona" value={filters.persona} all="Persona: todas" onChange={go}>
        {everyone.map((email) => (
          <option key={email} value={email}>
            {email}
          </option>
        ))}
      </Choice>

      <label htmlFor="buscar-movimiento" className="sr-only">
        No. de pieza o producto
      </label>
      <input
        id="buscar-movimiento"
        name="q"
        type="search"
        defaultValue={filters.q ?? ""}
        placeholder="No. de pieza o producto"
        className={`${control} w-full sm:w-56`}
      />
      <button type="submit" className="btn min-h-11 border border-gray-300 px-4 text-sm text-gray-900 hover:bg-gray-100 dark:border-gray-600 dark:text-white dark:hover:bg-gray-700">Buscar</button>
      <Link href="/movimientos" className="btn min-h-11 px-3 text-sm text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-900/30">Limpiar filtros</Link>
    </form>
  );
}

function Choice({
  label,
  name,
  value,
  all,
  onChange,
  children,
}: {
  label: string;
  name: string;
  value: string | null;
  all: string;
  onChange: () => void;
  children: React.ReactNode;
}) {
  const id = `filtro-${name}`;
  return (
    <div className="w-[calc(50%-0.25rem)] sm:w-auto">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select id={id} name={name} defaultValue={value ?? ""} onChange={onChange} className={`${control} w-full sm:max-w-56`}>
        <option value="">{all}</option>
        {children}
      </select>
    </div>
  );
}

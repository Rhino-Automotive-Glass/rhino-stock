"use client";

import { useState } from "react";
import type { PieceCount } from "@/app/lib/pieces/counts";
import { StockSearch } from "@/components/inventory/StockSearch";
import { matchesStockSearch } from "@/app/lib/inventory/search";

const sum = (counts: PieceCount[]) => counts.reduce((total, { piezas }) => total + piezas, 0);

/** Totals are always for all stock; search narrows the rows, not the warehouse totals. */
export function PiecesTable({ counts }: { counts: PieceCount[] }) {
  const [query, setQuery] = useState("");
  const total = sum(counts);
  const inHand = sum(counts.filter(({ holder }) => holder !== null));
  const inRacks = total - inHand;
  const shown = counts.filter(({ etiquetado, ubicacion, holder }) => matchesStockSearch(query, etiquetado, ubicacion, holder));

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 divide-x divide-gray-200 rounded-lg border border-gray-200 bg-gray-50 dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-900/50 sm:grid-cols-3">
        <div className="p-3 sm:p-4">
          <dt className="text-sm text-gray-600 dark:text-gray-400">Total con QR</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-gray-900 dark:text-white">{total}</dd>
        </div>
        <div className="p-3 sm:p-4">
          <dt className="text-sm text-gray-600 dark:text-gray-400">En racks</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-gray-900 dark:text-white">{inRacks}</dd>
        </div>
        <div className="col-span-2 border-t border-gray-200 p-3 dark:border-gray-700 sm:col-span-1 sm:border-t-0 sm:p-4">
          <dt className="text-sm text-gray-600 dark:text-gray-400">En mano</dt>
          <dd className={`mt-1 text-2xl font-semibold tabular-nums ${inHand > 0 ? "text-amber-800 dark:text-amber-300" : "text-gray-900 dark:text-white"}`}>{inHand}</dd>
        </div>
      </dl>
      {total === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-300 py-8 text-center text-gray-600 dark:border-gray-600 dark:text-gray-400">Todavía no hay piezas escaneadas.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <StockSearch query={query} onChange={setQuery} placeholder="Buscar producto, rack o persona" />
            <p role="status" className="text-sm tabular-nums text-gray-600 dark:text-gray-400">{query.trim() ? `${shown.length} de ${counts.length} resultados` : `${counts.length} ubicaciones por producto`}</p>
          </div>
          {shown.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-gray-600 dark:border-gray-600 dark:text-gray-400">No hay coincidencias. Prueba con otro producto, rack o correo.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50 text-gray-600 dark:bg-gray-900/50 dark:text-gray-400">
                  <tr>
                    <th scope="col" className="px-3 py-3 font-medium sm:px-4">Producto</th>
                    <th scope="col" className="px-3 py-3 font-medium sm:px-4">Rack / ubicación</th>
                    <th scope="col" className="px-3 py-3 text-right font-medium sm:px-4">Piezas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700 text-gray-900 dark:text-white">
                  {shown.map(({ etiquetado, ubicacion, piezas, holder }) => (
                    <tr key={JSON.stringify([etiquetado, ubicacion, holder])} className="hover:bg-gray-50 dark:hover:bg-gray-700/40">
                      <td className="px-3 py-3 font-medium [overflow-wrap:anywhere] sm:px-4">{etiquetado}</td>
                      <td className="px-3 py-3 [overflow-wrap:anywhere] sm:px-4">
                        {holder === null ? ubicacion : <span className="text-amber-800 dark:text-amber-200">En mano de {holder}</span>}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums sm:px-4">{piezas}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

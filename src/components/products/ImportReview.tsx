"use client";

import { useState } from "react";
import {
  describeImportError,
  describeLosses,
  describeReactivated,
  errorsCsv,
  fieldLabel,
  placeOf,
} from "@/app/lib/products/import/describe";
import type { ImportPreview, ImportRow, ProductLimits } from "@/types/products";
import { secondaryButton } from "./ProductDialog";
import { ProductText } from "./ProductText";

type Action = ImportRow["action"];

/** Every row is in exactly one of the first four. */
const GROUPS: { action: Action | "all"; label: string }[] = [
  { action: "invalid", label: "Con error" },
  { action: "create", label: "Nuevos" },
  { action: "update", label: "Cambian" },
  { action: "unchanged", label: "Sin cambios" },
  { action: "all", label: "Todas las filas" },
];
const BADGES: Record<Action, { label: string; className: string }> = {
  invalid: { label: "Con error", className: "bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-100" },
  create: { label: "Nuevo", className: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200" },
  update: { label: "Cambia", className: "bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-100" },
  unchanged: { label: "Sin cambios", className: "bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-100" },
};
/** Drawn at once; the rest, when asked. */
const STEP = 100;

/** What the file would do, row by row, and what is wrong in it. */
export function ImportReview({ preview: { totals, rows }, limits }: { preview: ImportPreview; limits: ProductLimits }) {
  const [group, setGroup] = useState<Action | "all">(totals.invalid > 0 ? "invalid" : "all");
  const [shown, setShown] = useState(STEP);
  const inGroup = group === "all" ? rows : rows.filter(({ action }) => action === group);
  const losses = describeLosses(totals);
  const reactivated = describeReactivated(totals);

  const downloadErrors = () => {
    const url = URL.createObjectURL(new Blob([errorsCsv(rows, limits)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "errores-de-importacion.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url));
  };

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Filas del archivo" className="flex flex-wrap gap-2">
        {GROUPS.map(({ action, label }) => {
          const count = action === "all" ? totals.rows : totals[action];
          return (
            <button
              key={action}
              type="button"
              aria-pressed={group === action}
              onClick={() => {
                setGroup(action);
                setShown(STEP);
              }}
              className={`min-w-24 flex-1 rounded-lg border px-3 py-2 text-left sm:flex-none ${
                group === action
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
              }`}
            >
              <span className="block text-xl font-semibold">{count.toLocaleString("es-MX")}</span>
              <span className="block text-sm">{label}</span>
            </button>
          );
        })}
      </div>

      {(losses.length > 0 || reactivated.length > 0) && (
        <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-100">
          <p className="font-medium">
            {totals.update === 1 ? "Del producto que cambia:" : `De los ${totals.update.toLocaleString("es-MX")} que cambian:`}
          </p>
          <ul className="list-inside list-disc text-sm">
            {[...losses, ...reactivated].map((text) => <li key={text}>{text}.</li>)}
          </ul>
        </div>
      )}

      {totals.invalid > 0 && (
        <button type="button" onClick={downloadErrors} className={secondaryButton}>
          Descargar los errores
        </button>
      )}

      {inGroup.length === 0 ? (
        <p className="card p-6 text-center text-gray-600 dark:text-gray-300">Ninguna fila.</p>
      ) : (
        <ul aria-label="Revisión del archivo" className="card divide-y divide-gray-200 dark:divide-gray-700">
          {inGroup.slice(0, shown).map((row) => <ReviewRow key={row.row} row={row} limits={limits} />)}
        </ul>
      )}
      {inGroup.length > shown && (
        <button type="button" onClick={() => setShown(shown + STEP)} className={`${secondaryButton} w-full sm:w-auto`}>
          Mostrar más filas ({(inGroup.length - shown).toLocaleString("es-MX")})
        </button>
      )}
    </div>
  );
}

const stateText = (active: boolean) => (active ? "Activo" : "Inactivo");

function ReviewRow({ row, limits }: { row: ImportRow; limits: ProductLimits }) {
  const { action, sku, before, after, changes, errors } = row;
  const badge = BADGES[action];
  const isUnread = errors.some(({ field, code }) => field === "row" || (field === "sku" && code !== "required"));
  return (
    <li className="grid gap-x-6 gap-y-2 p-4 md:grid-cols-[8rem_minmax(0,14rem)_minmax(0,1fr)]">
      <div className="flex items-center gap-3 md:block md:space-y-1">
        <p className="text-sm text-gray-600 dark:text-gray-300">{placeOf(row)}</p>
        <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${badge.className}`}>{badge.label}</span>
      </div>
      <p className="font-semibold text-gray-900 dark:text-white">
        <ProductText text={sku} empty={isUnread ? "No se pudo leer" : "Sin código"} />
      </p>
      <div className="space-y-1 text-sm text-gray-700 dark:text-gray-200">
        {errors.length > 0 && (
          <ul className="space-y-1 text-red-700 dark:text-red-300">
            {errors.map((error, index) => (
              <li key={index}>
                <span className="font-semibold">
                  {fieldLabel(error.field)}{error.cell && ` (celda ${error.cell})`}:
                </span>{" "}
                {describeImportError(error, limits)}
              </li>
            ))}
          </ul>
        )}
        {action === "create" && after && (
          <>
            <p><ProductText text={after.name} empty="Sin nombre" /></p>
            <p>Código de barras: <ProductText text={after.barcode} empty="No tiene" /></p>
            <p>{stateText(after.active)}</p>
          </>
        )}
        {action === "unchanged" && after && <p><ProductText text={after.name} empty="Sin nombre" /></p>}
        {action === "update" && before && after && changes.map((field) => {
          if (field === "active") {
            return (
              <p key={field} className={after.active ? undefined : "font-semibold text-amber-800 dark:text-amber-200"}>
                {after.active ? "Se reactiva" : "Se desactiva"}: estaba {stateText(before.active).toLowerCase()}.
              </p>
            );
          }
          return after[field] ? (
            <p key={field}>
              {fieldLabel(field)}: <ProductText text={before[field]} empty="vacío" />
              <span aria-hidden="true"> → </span><span className="sr-only"> cambia a </span>
              <strong><ProductText text={after[field]} /></strong>
            </p>
          ) : (
            <p key={field} className="font-semibold text-red-700 dark:text-red-300">
              Se borra {field === "name" ? "el nombre" : "el código de barras"}: <ProductText text={before[field]} />
            </p>
          );
        })}
      </div>
    </li>
  );
}

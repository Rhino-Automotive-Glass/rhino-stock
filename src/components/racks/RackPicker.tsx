"use client";

import { useId, useState } from "react";
import Link from "next/link";
import type { Area, Rack } from "@/app/lib/racks/areas";
import { countPieces, type RackStock, type StockByRack } from "@/app/lib/racks/stock";
import { RackDialog } from "./RackDialog";
import { RackIcon, WarehouseIcon } from "./icons";

const EMPTY: RackStock = { withQr: 0, counted: 0, rows: 0, products: [] };
/** Panes drawn in a button: enough to tell a full rack from an empty one. */
const PANES = 14;

/**
 * The racks of the list as buttons, by area. Nothing to type: a rack that is not
 * in the list cannot be chosen. A click opens the rack; choosing happens there,
 * after seeing what it holds.
 */
export function RackPicker({
  areas,
  stock,
  canManageRacks,
  onChoose,
}: {
  areas: Area[];
  stock: StockByRack;
  canManageRacks: boolean;
  onChoose: (rack: string) => void;
}) {
  const [open, setOpen] = useState<Rack | null>(null);
  const withRacks = areas.filter(({ racks }) => racks.length > 0);

  if (withRacks.length === 0) {
    return (
      <p role="status" className="text-gray-700 dark:text-gray-200">
        Todavía no hay racks.{" "}
        {canManageRacks ? (
          <>
            Agrégalos en{" "}
            <Link href="/racks" className="font-medium text-blue-600 underline dark:text-blue-400">
              Racks
            </Link>
            .
          </>
        ) : (
          "Pide a un administrador que los agregue."
        )}
      </p>
    );
  }

  return (
    <section aria-labelledby="elige-rack" className="space-y-5">
      <div>
        <h3 id="elige-rack" className="text-lg font-semibold text-gray-900 dark:text-white">
          Elige el rack
        </h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">Ábrelo para ver lo que tiene y registrar en él.</p>
      </div>

      {withRacks.map((area) => (
        <div key={area.id} role="group" aria-label={`Área ${area.name}`} className="space-y-2">
          <p aria-hidden="true" className="flex items-center gap-2 text-sm font-medium text-gray-600 dark:text-gray-300">
            <WarehouseIcon className="h-4 w-4 text-sky-600 dark:text-sky-300" />
            Área {area.name}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {area.racks.map((rack) => (
              <RackButton key={rack.id} rack={rack} stock={stock[rack.name] ?? EMPTY} onOpen={() => setOpen(rack)} />
            ))}
          </div>
        </div>
      ))}

      {open && (
        <RackDialog
          rackId={open.id}
          name={open.name}
          onClose={() => setOpen(null)}
          onChoose={() => {
            setOpen(null);
            onChoose(open.name);
          }}
        />
      )}
    </section>
  );
}

function RackButton({ rack, stock, onOpen }: { rack: Rack; stock: RackStock; onOpen: () => void }) {
  const tip = useId();
  const drawn = Math.min(stock.withQr, PANES);

  return (
    <div className="group relative">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Rack ${rack.name}, ${countPieces(stock.withQr)}`}
        aria-describedby={tip}
        className="flex w-full flex-col gap-2 rounded-lg border border-gray-200 bg-white p-3 text-left transition-colors hover:border-sky-400 hover:bg-sky-50 dark:border-gray-700 dark:bg-gray-900/50 dark:hover:border-sky-400/70 dark:hover:bg-sky-400/10"
      >
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 font-semibold text-gray-900 dark:text-white">
            <RackIcon className="h-4 w-4 flex-none text-gray-400" />
            <span className="truncate">{rack.name}</span>
          </span>
          <span className="flex-none text-sm tabular-nums text-gray-500 dark:text-gray-400">{stock.withQr}</span>
        </span>
        <span aria-hidden="true" className="flex h-5 items-end gap-[3px] border-b-2 border-gray-200 pb-px dark:border-gray-700">
          {Array.from({ length: drawn }, (_, index) => (
            <span key={index} className="pane-glass h-4 w-1 rounded-[1px] -skew-x-[8deg]" />
          ))}
          {stock.withQr > drawn && <span className="text-[10px] leading-none text-gray-500">+</span>}
        </span>
      </button>
      {/* Mouse only: on a touch screen the tap opens the rack, which shows the same. */}
      <div
        id={tip}
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-max max-w-60 -translate-x-1/2 rounded-lg bg-gray-900 px-3 py-2 text-sm text-white shadow-lg group-hover:block dark:bg-gray-950 dark:ring-1 dark:ring-gray-700"
      >
        {stock.products.length === 0
          ? "Vacío"
          : stock.products.slice(0, 6).map(({ etiquetado, withQr }) => (
              <span key={etiquetado} className="block tabular-nums">
                {etiquetado}: {withQr}
              </span>
            ))}
        {stock.products.length > 6 && <span className="block text-gray-400">y {stock.products.length - 6} más</span>}
      </div>
    </div>
  );
}

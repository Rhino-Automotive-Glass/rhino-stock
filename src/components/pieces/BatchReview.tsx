"use client";

import { useState } from "react";
import type { BatchRequest, CheckedLabel, Operation } from "@/app/lib/pieces/batch";
import { describeNumber } from "@/app/lib/pieces/text";
import type { Area } from "@/app/lib/racks/areas";

export const operations = { in: "Entrada", move: "Mover", out: "Salida" };
export const quantity = (count: number) => count === 1 ? "1 pieza" : `${count} piezas`;

export function LabelInfo({ label, details }: { label: CheckedLabel; details: boolean }) {
  const status = {
    new: "Nueva · Sin entrada",
    stock: details && label.ubicacion ? `En rack ${label.ubicacion}`
      : details && label.holder ? `En mano de ${label.holder}` : "En inventario",
    cancelled: "Etiqueta cancelada",
    already_out: "Ya salió del inventario",
    unknown: "Esta etiqueta no existe",
  }[label.result];
  const tone = label.result === "new" ? "text-blue-700 dark:text-blue-300"
    : label.result === "stock" ? "text-gray-600 dark:text-gray-300"
    : "text-amber-800 dark:text-amber-300";
  return (
    <span className="min-w-0 break-words text-sm">
      <span className="block font-medium tabular-nums">
        {details && label.etiquetado && `${label.etiquetado} `}{describeNumber(label.id)}
      </span>
      <span className={tone}>{status}</span>
    </span>
  );
}

/** Only eligible labels enter review. Unchecked pieces stay in the scan list. */
export function BatchReview({ operation, labels, total, areas, details, onCancel, onConfirm }: {
  operation: Operation;
  labels: CheckedLabel[];
  total: number;
  areas: Area[];
  details: boolean;
  onCancel: () => void;
  onConfirm: (request: BatchRequest) => void;
}) {
  const [chosen, setChosen] = useState(() => new Set(labels.map(({ id }) => id)));
  const [areaId, setAreaId] = useState("");
  const [rackId, setRackId] = useState("");
  const [reason, setReason] = useState<"sold" | "broken" | null>(null);
  const area = areas.find((item) => String(item.id) === areaId);
  const rack = area?.racks.find((item) => String(item.id) === rackId);
  const selected = labels.filter(({ id }) => chosen.has(id));
  const sameRack = (label: CheckedLabel) => details && operation === "move" && rack && rack.name === label.ubicacion;
  const blocked = selected.some(sameRack);
  const ready = selected.length > 0 && !blocked && (operation === "out" ? !!reason : !!rack);
  const confirm = () => {
    if (!ready) return;
    const scan_id = crypto.randomUUID();
    const versions = Object.fromEntries(selected.map(({ id, version }) => [id, version!]));
    if (operation === "out" && reason) onConfirm({ action: reason, destination: null, versions, scan_id });
    if (operation !== "out" && area && rack) {
      onConfirm({ action: operation, destination: { ...rack, areaId: area.id, area: area.name }, versions, scan_id });
    }
  };

  return (
    <section aria-labelledby="review-title" className="card mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      <div>
        <h3 id="review-title" tabIndex={-1} ref={focusTitle} className="text-lg font-semibold">{operations[operation]}</h3>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {operation === "in" ? "Solo piezas nuevas." : "Solo piezas en inventario."} Desmarca las que quieras dejar pendientes.
        </p>
      </div>
      <div>
        <div className="flex items-center justify-between gap-2 text-sm">
          <span role="status" className="font-medium">{selected.length} de {labels.length} seleccionadas</span>
          <button type="button" className="btn px-2 text-blue-700 dark:text-blue-300 hover:underline"
            onClick={() => setChosen(new Set(selected.length === labels.length ? [] : labels.map(({ id }) => id)))}>
            {selected.length === labels.length ? "Desmarcar todas" : "Seleccionar todas"}
          </button>
        </div>
        <ul aria-label="Piezas para revisar" className="max-h-[34dvh] divide-y divide-gray-200 overflow-y-auto rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          {labels.map((label) => (
            <li key={label.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-700">
                <input type="checkbox" className="size-5 shrink-0" checked={chosen.has(label.id)}
                  onChange={() => {
                    const next = new Set(chosen);
                    if (next.has(label.id)) next.delete(label.id);
                    else next.add(label.id);
                    setChosen(next);
                  }} />
                <LabelInfo label={label} details={details} />
                {sameRack(label) && <span className="ml-auto text-xs font-medium text-amber-800 dark:text-amber-300">Ya está aquí</span>}
              </label>
            </li>
          ))}
        </ul>
      </div>
      {operation === "out" ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Motivo de salida</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["sold", "broken"] as const).map((value) => (
              <label key={value} className="btn btn-secondary has-checked:border-blue-600 dark:has-checked:border-blue-400">
                <input type="radio" name="reason" checked={reason === value} onChange={() => setReason(value)} />
                {value === "sold" ? "Vendida" : "Rota"}
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-sm font-medium">
            Área de destino
            <select className="input-base mt-1" value={areaId} onChange={(e) => { setAreaId(e.target.value); setRackId(""); }}>
              <option value="">Elige un área</option>
              {areas.map((item) => <option key={item.id} value={item.id} disabled={!item.racks.length}>{item.name}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm font-medium">
            Rack de destino
            <select className="input-base mt-1" disabled={!area} value={rackId} onChange={(e) => setRackId(e.target.value)}>
              <option value="">Elige un rack</option>
              {area?.racks.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        </div>
      )}
      {blocked && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">Desmarca las piezas que ya están en ese rack o elige otro.</p>}
      <div className="border-t border-gray-200 pt-4 dark:border-gray-700">
        <p className="mb-3 break-words text-sm">
          <strong>{quantity(selected.length)}{rack && ` → ${area?.name} / ${rack.name}`}{reason && (reason === "sold" ? " · Venta" : " · Rotura")}</strong>
          {total > selected.length && ` · Pendientes después de confirmar: ${total - selected.length}`}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary btn-md grow" onClick={onCancel}>Cancelar</button>
          <button type="button" className={`btn btn-md grow ${operation === "out" ? "btn-danger" : "btn-primary"}`}
            disabled={!ready} onClick={confirm}>Confirmar {operation === "move" ? "movimiento" : operations[operation].toLowerCase()}</button>
        </div>
      </div>
    </section>
  );
}

function focusTitle(element: HTMLHeadingElement | null) {
  element?.focus();
}

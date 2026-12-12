"use client";

import { useState } from "react";
import { postJson } from "@/app/lib/pieces/client";
import { normalizeRack } from "@/app/lib/pieces/labels";
import { createScanQueue, type QueuedScan } from "@/app/lib/pieces/scan-queue";
import { describeAlert, describeScan } from "@/app/lib/pieces/text";
import type { ScanInResponse } from "@/types/pieces";
import { ScanAlert } from "./ScanAlert";
import { Scanner, playSound } from "./Scanner";
import { TypedPiece } from "./TypedPiece";
import { useLeaveWarning } from "./useLeaveWarning";

const save = (scan: QueuedScan) =>
  postJson<ScanInResponse>("/api/pieces/in", {
    piece_id: scan.pieceId,
    rack: scan.rack,
    scan_id: scan.scanId,
    confirm: scan.confirm,
  });

const toneClass = {
  ok: "text-green-700 dark:text-green-300",
  alert: "text-amber-700 dark:text-amber-300",
  error: "text-red-700 dark:text-red-300 font-semibold",
  waiting: "text-gray-500 dark:text-gray-400",
};

export function ScanIn({ racks }: { racks: string[] }) {
  const [rack, setRack] = useState<string | null>(null);
  const [isChoosingRack, setIsChoosingRack] = useState(true);
  const [scans, setScans] = useState<QueuedScan[]>([]);
  const [closedAlerts, setClosedAlerts] = useState<ReadonlySet<string>>(new Set());
  const [sawUnknownCode, setSawUnknownCode] = useState(false);

  const [queue] = useState(() => {
    const announced = new Map<string, string>();
    return createScanQueue(save, (latest) => {
      setScans(latest);
      for (const scan of latest) {
        const { tone } = describeScan(scan);
        if (tone === "waiting") continue;
        const sound = tone === "ok" ? "ok" : "alert";
        if (announced.get(scan.scanId) === sound) continue;
        announced.set(scan.scanId, sound);
        playSound(sound);
      }
    });
  });

  useLeaveWarning(
    scans.some(({ state }) => state !== "done"),
    "Hay piezas sin guardar. ¿Salir de todos modos?"
  );

  // One alert at a time, oldest first.
  const alerting = scans.findLast(
    (scan) => scan.response && describeAlert(scan.pieceId, scan.response) && !closedAlerts.has(scan.scanId)
  );
  const alert = alerting?.response && describeAlert(alerting.pieceId, alerting.response);
  const closeAlert = () => alerting && setClosedAlerts((closed) => new Set(closed).add(alerting.scanId));

  const confirmAs = (confirm: "move" | "return", label: string) => ({
    label,
    onClick: () => {
      closeAlert();
      if (alerting) queue.add(alerting.pieceId, alerting.rack, confirm);
    },
  });
  const alertAction =
    alerting?.response?.result === "duplicate_other_rack"
      ? confirmAs("move", `Mover a ${alerting.rack}`)
      : alerting?.response?.result === "already_out"
        ? confirmAs("return", "Regresar al stock")
        : undefined;

  const handleScan = (pieceId: number) => {
    if (rack !== null) queue.add(pieceId, rack);
  };
  const savedCount = scans.filter((scan) => describeScan(scan).tone === "ok").length;

  return (
    <div className="space-y-6 max-w-xl mx-auto">
      {isChoosingRack || rack === null ? (
        <RackChooser
          racks={racks}
          onChoose={(chosen) => {
            setRack(chosen);
            setIsChoosingRack(false);
          }}
        />
      ) : (
        <div className="flex items-center justify-between gap-4">
          <p className="text-lg font-semibold text-gray-900 dark:text-white">Rack: {rack}</p>
          <button
            type="button"
            onClick={() => setIsChoosingRack(true)}
            className="btn px-4 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
          >
            Cambiar
          </button>
        </div>
      )}

      {rack !== null && (
        <>
          <Scanner
            paused={alert != null || sawUnknownCode || isChoosingRack}
            onScan={handleScan}
            onUnknown={() => {
              setSawUnknownCode(true);
              playSound("alert");
            }}
          />
          {!isChoosingRack && <TypedPiece onScan={handleScan} />}

          <section>
            <h3 id="escaneadas" className="text-sm font-medium text-gray-700 dark:text-gray-200">
              Escaneadas
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {savedCount} {savedCount === 1 ? "pieza guardada" : "piezas guardadas"}
            </p>
            <ul aria-labelledby="escaneadas" className="mt-2 divide-y divide-gray-200 dark:divide-gray-700">
              {scans.map((scan) => {
                const { tone, text } = describeScan(scan);
                return (
                  <li key={scan.scanId} className={`py-3 flex items-center justify-between gap-4 ${toneClass[tone]}`}>
                    <span className="min-w-0 break-words">{text}</span>
                    {tone === "error" && (
                      <button
                        type="button"
                        onClick={() => queue.retry(scan.scanId)}
                        className="btn px-3 py-2 text-sm border border-current"
                      >
                        Reintentar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}

      {alert ? (
        <ScanAlert title={alert.title} detail={alert.detail} action={alertAction} onClose={closeAlert} />
      ) : (
        sawUnknownCode && (
          <ScanAlert
            title="Este código no es una etiqueta de Rhino Stock"
            onClose={() => setSawUnknownCode(false)}
          />
        )
      )}
    </div>
  );
}

function RackChooser({ racks, onChoose }: { racks: string[]; onChoose: (rack: string) => void }) {
  const [text, setText] = useState("");
  const typed = normalizeRack(text);
  const matches = racks.filter((rack) => typed === null || rack.includes(typed));

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (typed !== null) onChoose(typed);
      }}
      className="space-y-4"
    >
      <div className="space-y-2">
        <label htmlFor="rack" className="block text-sm font-medium text-gray-700 dark:text-gray-200">
          Rack
        </label>
        <input
          id="rack"
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={40}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Ej: A14"
          className="input-base"
        />
      </div>
      <button type="submit" disabled={typed === null} className="btn btn-primary btn-md w-full">
        Usar este rack
      </button>
      {matches.length > 0 && (
        <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto" aria-label="Racks en uso" role="group">
          {matches.map((rack) => (
            <button
              key={rack}
              type="button"
              onClick={() => onChoose(rack)}
              className="btn px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
            >
              {rack}
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

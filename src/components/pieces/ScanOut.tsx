"use client";

import { useRef, useState } from "react";
import { getJson, postJson } from "@/app/lib/pieces/client";
import { describeAlert, describeNumber } from "@/app/lib/pieces/text";
import type { PieceEvent, ScanOutResponse, StockPiece } from "@/types/pieces";
import { ErrorMessage } from "./ErrorMessage";
import { ScanAlert } from "./ScanAlert";
import { Scanner, playSound } from "./Scanner";
import { TypedPiece } from "./TypedPiece";
import { useLeaveWarning } from "./useLeaveWarning";

type Reason = "sold" | "broken";
type Problem = ScanOutResponse["pieces"][number]["problem"];

const reasons: { value: Reason; label: string; one: string; many: string }[] = [
  { value: "sold", label: "Vendida", one: "vendida", many: "vendidas" },
  { value: "broken", label: "Rota", one: "rota", many: "rotas" },
];

const problemText: Record<NonNullable<Problem>, string> = {
  already_out: "Ya salió del stock",
  cancelled: "Etiqueta cancelada",
  unknown: "Esta etiqueta no existe",
};

export function ScanOut() {
  const [reason, setReason] = useState<Reason | null>(null);
  const [pieces, setPieces] = useState<StockPiece[]>([]);
  const [problems, setProblems] = useState<ReadonlyMap<number, Problem>>(new Map());
  const [alert, setAlert] = useState<{ title: string; detail: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // The last save got no answer, so it may have worked. Until a retry says so,
  // the list may not change: the next answer has to be about exactly this one.
  const [isUncertain, setIsUncertain] = useState(false);

  // One per list: a retry of the same list is recognised by the server.
  const scanId = useRef<string | null>(null);
  const checking = useRef(new Set<number>());

  useLeaveWarning(pieces.length > 0, "Hay piezas en la lista sin registrar. ¿Salir de todos modos?");

  const showAlert = (title: string, detail: string | null) => {
    setAlert({ title, detail });
    playSound("alert");
  };

  const handleScan = async (pieceId: number) => {
    if (isUncertain) {
      setNotice("Primero termina de registrar esta salida");
      return;
    }
    setNotice(null);
    if (pieces.some(({ id }) => id === pieceId)) {
      setNotice(`${describeNumber(pieceId)} ya está en la lista`);
      return;
    }
    if (checking.current.has(pieceId)) return;

    checking.current.add(pieceId);
    const found = await getJson<{ piece: StockPiece; last: PieceEvent }>(`/api/pieces/${pieceId}`);
    checking.current.delete(pieceId);

    if (!found.ok) return showAlert(`${describeNumber(pieceId)} no se agregó`, found.message);

    const { piece, last } = found.value;
    if (piece.status !== "printed" && piece.status !== "in_rack") {
      const result = piece.status === "cancelled" ? "cancelled" : "already_out";
      const refusal = describeAlert(pieceId, { result, piece, last });
      return showAlert(refusal?.title ?? "", refusal?.detail ?? null);
    }

    setPieces((listed) => (listed.some(({ id }) => id === pieceId) ? listed : [piece, ...listed]));
    playSound("ok");
  };

  const handleRemove = (pieceId: number) => {
    setPieces((listed) => listed.filter(({ id }) => id !== pieceId));
    setError(null);
  };

  const handleSave = async () => {
    if (reason === null || pieces.length === 0) return;
    scanId.current ??= crypto.randomUUID();

    setIsSaving(true);
    setError(null);
    setNotice(null);
    const saved = await postJson<ScanOutResponse>("/api/pieces/out", {
      piece_ids: pieces.map(({ id }) => id),
      reason,
      scan_id: scanId.current,
    });
    setIsSaving(false);
    setIsUncertain(!saved.ok && saved.retry);

    if (!saved.ok) {
      const answer = saved.body as Partial<ScanOutResponse> | undefined;
      setProblems(new Map(answer?.pieces?.map(({ id, problem }) => [id, problem])));
      setError(
        saved.retry
          ? `${saved.message}. Todavía no se sabe si la salida se guardó: vuelve a presionar Registrar salida.`
          : saved.message
      );
      playSound("alert");
      return;
    }

    const { one, many } = reasons.find(({ value }) => value === reason)!;
    const count = saved.value.pieces.length;
    setNotice(`Salida registrada: ${count === 1 ? `1 pieza (${one})` : `${count} piezas (${many})`}`);
    setPieces([]);
    setProblems(new Map());
    scanId.current = null;
    playSound("ok");
  };

  return (
    <div className="space-y-6 max-w-xl mx-auto">
      <fieldset disabled={isSaving || isUncertain} className="flex gap-3">
        <legend className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-200">¿Por qué salen?</legend>
        {reasons.map(({ value, label }) => (
          <label
            key={value}
            className={`btn btn-md flex-1 gap-2 border cursor-pointer text-gray-900 dark:text-white ${
              reason === value ? "border-blue-600 bg-blue-50 dark:bg-blue-900/30" : "border-gray-300 dark:border-gray-600"
            }`}
          >
            <input type="radio" name="reason" checked={reason === value} onChange={() => setReason(value)} />
            {label}
          </label>
        ))}
      </fieldset>

      {notice && (
        <p
          role="status"
          className="p-4 rounded-lg bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 text-green-700 dark:text-green-300 font-medium"
        >
          {notice}
        </p>
      )}

      {reason !== null && (
        <>
          <Scanner
            paused={alert !== null || isSaving || isUncertain}
            onScan={handleScan}
            onUnknown={() => showAlert("Este código no es una etiqueta de Rhino Stock", null)}
          />
          <TypedPiece onScan={handleScan} />

          <section>
            <h3 id="por-salir" className="text-sm font-medium text-gray-700 dark:text-gray-200">
              Por salir
            </h3>
            <ul aria-labelledby="por-salir" className="mt-2 divide-y divide-gray-200 dark:divide-gray-700">
              {pieces.map((piece) => {
                const problem = problems.get(piece.id);
                return (
                  <li key={piece.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0 text-gray-900 dark:text-white">
                      <span className="block break-words">
                        {piece.etiquetado} {describeNumber(piece.id)}
                      </span>
                      {problem ? (
                        <span className="block text-sm font-semibold text-red-700 dark:text-red-300">
                          {problemText[problem]}
                        </span>
                      ) : piece.status === "printed" ? (
                        <span className="block text-sm text-amber-700 dark:text-amber-300">
                          ⚠ Nunca se escaneó en un rack
                        </span>
                      ) : (
                        <span className="block text-sm text-gray-500 dark:text-gray-400">Rack {piece.ubicacion}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemove(piece.id)}
                      disabled={isSaving || isUncertain}
                      aria-label={`Quitar ${describeNumber(piece.id)}`}
                      className="btn px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
                    >
                      Quitar
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {error && <ErrorMessage>{error}</ErrorMessage>}

          <button
            type="button"
            onClick={handleSave}
            disabled={pieces.length === 0 || isSaving}
            className="btn btn-primary btn-md w-full"
          >
            {isSaving ? "Guardando..." : `Registrar salida (${pieces.length})`}
          </button>
        </>
      )}

      {alert && <ScanAlert title={alert.title} detail={alert.detail} onClose={() => setAlert(null)} />}
    </div>
  );
}

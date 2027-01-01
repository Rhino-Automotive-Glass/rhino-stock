"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getJson, postJson } from "@/app/lib/pieces/client";
import { describeAlert, describeNumber } from "@/app/lib/pieces/text";
import { branding } from "@/app/lib/deployment";
import { refusedCodeMessage } from "@/app/lib/pieces/scan-messages";
import type { PieceEvent, ScanOutResponse, StockPiece } from "@/types/pieces";
import { useInventoryCheck, useInventoryTrust } from "@/components/access/InventoryGuard";
import { ErrorMessage } from "./ErrorMessage";
import { ScanAlert } from "./ScanAlert";
import { Scanner, playSound } from "./Scanner";
import { readStored, writeStored } from "./stored";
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

const STORED = "salida-sin-registrar";
const UNCERTAIN = "Todavía no se sabe si la salida se guardó: vuelve a presionar Registrar salida.";

/** A piece of the list. Only its number for who may not see the inventory. */
type ListedPiece = Pick<StockPiece, "id"> & Partial<Pick<StockPiece, "etiquetado" | "status" | "ubicacion" | "holder">>;

/** The list as it was when the page was left without saving it. */
interface StoredList {
  reason: Reason | null;
  pieces: ListedPiece[];
  scanId: string;
  isUncertain: boolean;
}

const never = () => () => {};

export function ScanOut({ userId, canView }: { userId: string; canView: boolean }) {
  // Wait for the browser’s saved list before displaying the form.
  const isInBrowser = useSyncExternalStore(never, () => true, () => false);
  return isInBrowser ? <ScanOutList key={`${userId} ${canView}`} userId={userId} canView={canView} /> : <p role="status" className="text-sm text-gray-600 dark:text-gray-400">Preparando salida…</p>;
}

function ScanOutList({ userId, canView }: { userId: string; canView: boolean }) {
  const [kept] = useState(() => {
    const list = readStored<StoredList>(STORED, userId);
    // The list may be from before the permission was taken away.
    return list && !canView ? { ...list, pieces: list.pieces.map(({ id }) => ({ id })) } : list;
  });
  const showsDetails = useInventoryTrust() && canView;
  const checkAccess = useInventoryCheck();
  const [reason, setReason] = useState<Reason | null>(kept?.reason ?? null);
  const [pieces, setPieces] = useState<ListedPiece[]>(kept?.pieces ?? []);
  // One per list: a retry of the same list is recognised by the server.
  const [scanId, setScanId] = useState(() => kept?.scanId ?? crypto.randomUUID());
  // A save got no answer, so it may have worked. Until an answer about this same
  // list arrives, the list may not change.
  const [isUncertain, setIsUncertain] = useState(kept?.isUncertain ?? false);

  const [problems, setProblems] = useState<ReadonlyMap<number, Problem>>(new Map());
  const [alert, setAlert] = useState<{ title: string; detail: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(
    kept && !kept.isUncertain ? "Esta lista quedó sin registrar. Revísala: quita las piezas que no salen." : null
  );
  const [error, setError] = useState<string | null>(kept?.isUncertain ? UNCERTAIN : null);
  const [isSaving, setIsSaving] = useState(false);
  const [searching, setSearching] = useState<ReadonlySet<number>>(new Set());
  const checking = useRef(new Set<number>());

  useEffect(() => {
    // If the page is closed while it is saving, nobody sees the answer.
    const list: StoredList = { reason, pieces, scanId, isUncertain: isUncertain || isSaving };
    writeStored(STORED, userId, pieces.length > 0 ? list : null);
  }, [userId, reason, pieces, scanId, isUncertain, isSaving]);

  useLeaveWarning(pieces.length > 0, "Hay piezas en la lista sin registrar. ¿Salir de todos modos?");

  const showAlert = (title: string, detail: string | null) => {
    setAlert({ title, detail });
    playSound("alert");
  };

  const handleScan = async (pieceId: number) => {
    if (isSaving) return;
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

    playSound("scannedOut");
    // By number: the server checks each piece when the list is registered.
    if (!canView) return setPieces((listed) => [{ id: pieceId }, ...listed]);
    checking.current.add(pieceId);
    setSearching(new Set(checking.current));
    const found = await getJson<{ piece: StockPiece; last: PieceEvent }>(`/api/pieces/${pieceId}`);
    checking.current.delete(pieceId);
    setSearching(new Set(checking.current));

    if (!found.ok) {
      if (!found.retry) checkAccess();
      return showAlert(`${describeNumber(pieceId)} no se agregó`, found.message);
    }

    const { piece, last } = found.value;
    if (piece.status !== "printed" && piece.status !== "in_rack" && piece.status !== "in_hand") {
      const result = piece.status === "cancelled" ? "cancelled" : "already_out";
      const refusal = describeAlert(pieceId, { result, piece, last });
      return showAlert(refusal?.title ?? "", refusal?.detail ?? null);
    }

    setPieces((listed) => (listed.some(({ id }) => id === pieceId) ? listed : [piece, ...listed]));
  };

  const handleRemove = (pieceId: number) => {
    setPieces((listed) => listed.filter(({ id }) => id !== pieceId));
    setError(null);
  };

  const handleSave = async () => {
    if (reason === null || pieces.length === 0) return;

    setIsSaving(true);
    setError(null);
    setNotice(null);
    const saved = await postJson<ScanOutResponse>("/api/pieces/out", {
      actor_id: userId,
      piece_ids: pieces.map(({ id }) => id),
      reason,
      scan_id: scanId,
    });
    setIsSaving(false);

    if (!saved.ok) {
      const answer = saved.body as Partial<ScanOutResponse> | undefined;
      // Only "conflict" says that nothing was saved. A session that ended, or a
      // refusal, says nothing about an earlier try that got no answer.
      const isUnknown = saved.retry || (isUncertain && answer?.result !== "conflict");
      setIsUncertain(isUnknown);
      setProblems(new Map(answer?.pieces?.map(({ id, problem }) => [id, problem])));
      setError(isUnknown ? `${saved.message.replace(/\.$/, "")}. ${UNCERTAIN}` : saved.message);
      playSound("alert");
      return;
    }

    const { one, many } = reasons.find(({ value }) => value === reason)!;
    const count = saved.value.pieces.length;
    setNotice(`Salida registrada: ${count === 1 ? `1 pieza (${one})` : `${count} piezas (${many})`}`);
    setPieces([]);
    setProblems(new Map());
    setIsUncertain(false);
    setScanId(crypto.randomUUID());
    playSound("savedOut");
  };

  return (
    <div className="card max-w-2xl space-y-6 p-4 sm:p-6">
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

      {reason === null && <p className="text-sm text-gray-600 dark:text-gray-400">Elige el motivo de salida para comenzar a escanear.</p>}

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
            onUnknown={(kind) => showAlert(refusedCodeMessage(kind, branding.productName), null)}
          />
          <TypedPiece onScan={handleScan} disabled={isSaving} />

          <section>
            <h3 id="por-salir" className="text-sm font-medium text-gray-700 dark:text-gray-200">
              Por salir
            </h3>
            {pieces.length === 0 && <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">Escanea o escribe el número de una etiqueta para agregarla a la salida.</p>}
            <ul aria-labelledby="por-salir" className="mt-2 divide-y divide-gray-200 dark:divide-gray-700">
              {pieces.map((piece) => {
                const problem = problems.get(piece.id);
                return (
                  <li key={piece.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0 text-gray-900 dark:text-white">
                      <span className="block break-words">
                        {showsDetails && piece.etiquetado} {describeNumber(piece.id)}
                      </span>
                      {problem ? (
                        <span className="block text-sm font-semibold text-red-700 dark:text-red-300">
                          {problemText[problem]}
                        </span>
                      ) : !showsDetails || !piece.status ? null : piece.status === "printed" ? (
                        <span className="block text-sm text-amber-700 dark:text-amber-300">
                          ⚠ Nunca se escaneó en un rack
                        </span>
                      ) : piece.status === "in_hand" ? (
                        <span className="block text-sm text-gray-500 dark:text-gray-400">En mano de {piece.holder}</span>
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
            disabled={pieces.length === 0 || isSaving || searching.size > 0}
            className="btn btn-primary btn-md w-full"
          >
            {isSaving ? "Guardando..." : searching.size > 0 ? "Buscando..." : `Registrar salida (${pieces.length})`}
          </button>
        </>
      )}

      {alert && <ScanAlert title={alert.title} detail={alert.detail} onClose={() => setAlert(null)} />}
    </div>
  );
}

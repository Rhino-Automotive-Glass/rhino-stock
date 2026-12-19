"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/app/lib/pieces/client";
import type { HandPiece } from "@/app/lib/pieces/hand";
import { describeNumber, describePickUp } from "@/app/lib/pieces/text";
import type { Area, Rack } from "@/app/lib/racks/areas";
import { countPieces, type StockByRack } from "@/app/lib/racks/stock";
import type { PickUpResponse, PutDownResponse } from "@/types/pieces";
import { RackManager } from "@/components/racks/RackManager";
import { ErrorMessage } from "./ErrorMessage";
import { Scanner, playSound } from "./Scanner";
import { TypedPiece } from "./TypedPiece";
import { useLeaveWarning } from "./useLeaveWarning";
import { usePickUpQueue } from "./useScanQueue";

const toneClass = {
  ok: "text-green-700 dark:text-green-300",
  alert: "text-amber-700 dark:text-amber-300",
  error: "text-red-700 dark:text-red-300 font-semibold",
  waiting: "text-gray-500 dark:text-gray-400",
};

/**
 * Mover: pieces go from a rack into the person's hand (scanned, or chosen in a
 * rack's window), and from the hand into a rack. Scanning a piece in somebody
 * else's hand takes it into this one: that is how pieces change hands.
 */
export function MovePieces({
  userId,
  hand,
  areas,
  stock,
  elsewhere,
  canManageRacks,
}: {
  userId: string;
  /** The pieces in this person's hand now. */
  hand: HandPiece[];
  areas: Area[];
  stock: StockByRack;
  elsewhere: { place: string; units: number }[];
  canManageRacks: boolean;
}) {
  const router = useRouter();
  const { scans, getQueue } = usePickUpQueue(userId);
  // Ticked by default: the ones taken off are remembered, so new ones come ticked.
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // One per put-down until it is answered, so a retry is recognised by the server.
  const putDownId = useRef<string | null>(null);
  const ticked = hand.filter(({ id }) => !unticked.has(id));

  // Each answer is heard once, and brings the hand, the map and the header up to date.
  const answered = useRef<Set<string>>(null);
  useEffect(() => {
    // Scans already answered when the page opens were heard before.
    const isFirstLook = answered.current === null;
    answered.current ??= new Set();
    let isChanged = false;
    for (const scan of scans) {
      if ((scan.state !== "done" && scan.state !== "failed") || answered.current.has(scan.scanId)) continue;
      answered.current.add(scan.scanId);
      if (isFirstLook) continue;
      playSound(describePickUp(scan).tone === "ok" ? "savedIn" : "alert");
      isChanged ||= scan.state === "done";
    }
    if (isChanged) router.refresh();
  }, [scans, router]);

  useLeaveWarning(
    scans.some(({ state }) => state !== "done"),
    "Hay piezas sin guardar. ¿Salir de todos modos?"
  );

  const clearMessages = () => {
    setNotice(null);
    setProblems([]);
    setError(null);
  };

  const handleScan = (pieceId: number) => {
    clearMessages();
    getQueue().add(pieceId, "mano");
  };

  const pickUp = async (rack: Rack, pieceIds: number[]) => {
    clearMessages();
    setIsSaving(true);
    const saved = await postJson<PickUpResponse>("/api/pieces/pick-up", {
      actor_id: userId,
      piece_ids: pieceIds,
      scan_id: crypto.randomUUID(),
      scanned: false,
      rack_id: rack.id,
    });
    setIsSaving(false);

    if (!saved.ok) {
      setError(saved.message);
      playSound("alert");
      return false;
    }

    const taken = saved.value.pieces.filter(({ result }) => result === "picked_up" || result === "in_your_hand");
    const left = saved.value.pieces.filter(({ result }) => result !== "picked_up" && result !== "in_your_hand");
    if (taken.length > 0) setNotice(`Levantaste ${countPieces(taken.length)} de ${rack.name}`);
    setProblems(
      left.map(({ id, result, mano, rack: currentRack }) =>
        result === "changed_rack"
          ? `${describeNumber(id)} ya no estaba en ${rack.name}: está en ${currentRack}`
          : result === "held_by_other"
            ? `${describeNumber(id)} ya no estaba en el rack: la tiene ${mano}`
            : result === "already_out"
              ? `${describeNumber(id)} ya salió del stock`
              : `${describeNumber(id)} ya no estaba en el rack`
      )
    );
    playSound(left.length > 0 ? "alert" : "savedIn");
    router.refresh();
    return true;
  };

  /** Into `rack`, or each back where it came from. */
  const putDown = async (rack: string | null) => {
    clearMessages();
    if (ticked.length === 0) {
      setError("Marca las piezas que quieres dejar.");
      return false;
    }

    setIsSaving(true);
    putDownId.current ??= crypto.randomUUID();
    const saved = await postJson<PutDownResponse>("/api/pieces/put-down", {
      actor_id: userId,
      piece_ids: ticked.map(({ id }) => id),
      rack,
      scan_id: putDownId.current,
    });
    setIsSaving(false);

    if (!saved.ok) {
      // Without an answer it may have been saved: the same id lets the server tell.
      if (!saved.retry) putDownId.current = null;
      setError(saved.message);
      playSound("alert");
      return false;
    }
    putDownId.current = null;

    if (saved.value.result === "unknown_rack") {
      setError("Ese rack ya no está en la lista. Elige otro.");
      playSound("alert");
      return false;
    }

    const done = saved.value.pieces.filter(({ result }) => result === "put_down");
    const left = saved.value.pieces.filter(({ result }) => result !== "put_down");
    if (done.length > 0) {
      setNotice(
        rack === null
          ? `Regresaste ${countPieces(done.length)} a su rack`
          : `Dejaste ${countPieces(done.length)} en ${done[0].ubicacion}`
      );
    }
    setProblems(
      left.map(({ id, result }) =>
        result === "no_rack"
          ? `${describeNumber(id)}: su rack ya no está en la lista; sigue en tu mano`
          : `${describeNumber(id)} ya no estaba en tu mano`
      )
    );
    playSound(left.length > 0 ? "alert" : "savedIn");
    setUnticked(new Set());
    router.refresh();
    return true;
  };

  return (
    <div className="space-y-6">
      {notice && (
        <p
          role="status"
          className="max-w-xl rounded-lg border border-green-200 bg-green-50 p-4 font-medium text-green-700 dark:border-green-800 dark:bg-green-900/30 dark:text-green-300"
        >
          {notice}
        </p>
      )}
      {problems.length > 0 && (
        <div
          role="alert"
          className="max-w-xl rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-800 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200"
        >
          <ul className="space-y-1">
            {problems.map((problem) => (
              <li key={problem}>⚠ {problem}</li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <div className="max-w-xl">
          <ErrorMessage>{error}</ErrorMessage>
        </div>
      )}

      {hand.length > 0 ? (
        <section
          aria-labelledby="en-mano"
          className="max-w-xl space-y-3 rounded-xl border-2 border-dashed border-amber-400 bg-amber-50/60 p-4 dark:border-amber-400/60 dark:bg-amber-400/10"
        >
          <h3 id="en-mano" className="text-lg font-semibold text-gray-900 dark:text-white">
            En mano: {countPieces(hand.length)}
          </h3>
          <ul className="divide-y divide-amber-200 dark:divide-amber-400/20">
            {hand.map((piece) => (
              <li key={piece.id} className="flex items-center gap-3 py-2">
                <input
                  id={`mano-${piece.id}`}
                  type="checkbox"
                  checked={!unticked.has(piece.id)}
                  onChange={() =>
                    setUnticked((current) => {
                      const next = new Set(current);
                      if (!next.delete(piece.id)) next.add(piece.id);
                      return next;
                    })
                  }
                  className="h-5 w-5 flex-none accent-blue-600"
                />
                <label htmlFor={`mano-${piece.id}`} className="min-w-0 flex-auto cursor-pointer">
                  <span className="block break-words font-medium text-gray-900 dark:text-white">
                    {piece.etiquetado} {describeNumber(piece.id)}
                  </span>
                  <span className="block break-words text-sm text-gray-600 dark:text-gray-400">
                    de {piece.fromRack ?? piece.fromHand ?? "un lugar sin registrar"}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-700 dark:text-gray-200">Para dejarlas, toca el rack en el mapa.</p>
          <button
            type="button"
            onClick={() => putDown(null)}
            disabled={isSaving || ticked.length === 0}
            className="btn btn-md border border-gray-300 bg-white text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          >
            Regresarlas a su rack
          </button>
        </section>
      ) : (
        <p className="max-w-xl text-gray-700 dark:text-gray-200">
          No tienes piezas en mano. Escanea las que levantes, o toca un rack para elegirlas.
        </p>
      )}

      <div className="max-w-xl space-y-4">
        <Scanner
          paused={isSaving}
          onScan={handleScan}
          onUnknown={() => {
            setProblems(["Este código no es una etiqueta de Rhino Stock"]);
            playSound("alert");
          }}
        />
        <TypedPiece onScan={handleScan} />
        {scans.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-medium text-gray-700 dark:text-gray-200">Lo que escaneaste</h3>
            <ul aria-label="Escaneos" className="space-y-1">
              {scans.map((scan) => {
                const { tone, text } = describePickUp(scan);
                return (
                  <li key={scan.scanId} className={`flex flex-wrap items-center gap-2 ${toneClass[tone]}`}>
                    <span className="min-w-0 break-words">{text}</span>
                    {(scan.state === "failed" || scan.state === "retrying") && (
                      <button
                        type="button"
                        onClick={() => getQueue().retry(scan.scanId)}
                        className="btn px-3 py-1 text-sm border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
                      >
                        Reintentar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      <RackManager
        areas={areas}
        stock={stock}
        elsewhere={elsewhere}
        canManage={canManageRacks}
        moving={{ handCount: ticked.length, onPickUp: pickUp, onPutDown: putDown }}
      />
    </div>
  );
}

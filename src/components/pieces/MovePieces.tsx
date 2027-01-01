"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { MAX_MOVE } from "@/app/lib/pieces/move";
import { readStored, writeStored } from "./stored";
import { postJson } from "@/app/lib/pieces/client";
import type { HandPiece } from "@/app/lib/pieces/hand";
import { describeNumber, describePickUp, withoutPickUpDetails } from "@/app/lib/pieces/text";
import { branding } from "@/app/lib/deployment";
import { refusedCodeMessage } from "@/app/lib/pieces/scan-messages";
import type { Area, Rack } from "@/app/lib/racks/areas";
import { countPieces, type StockByRack } from "@/app/lib/racks/stock";
import type { PickUpResponse, PutDownResponse } from "@/types/pieces";
import { Inventory, useInventoryTrust } from "@/components/access/InventoryGuard";
import { RackManager } from "@/components/racks/RackManager";
import { ErrorMessage } from "./ErrorMessage";
import { Scanner, playSound } from "./Scanner";
import { TypedPiece } from "./TypedPiece";
import { useLeaveWarning } from "./useLeaveWarning";
import { usePickUpQueue } from "./useScanQueue";

const STORED = "movimiento-pendiente";
interface PutDown {
  actor_id: string;
  piece_ids: number[];
  rack: string | null;
  scan_id: string;
}

const never = () => () => {};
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
export function MovePieces(props: MoveProps) {
  // Load this user's pending request before enabling any move.
  const ready = useSyncExternalStore(never, () => true, () => false);
  // Its messages name racks and people: a new list when the permission changes.
  return ready ? <MoveList key={`${props.userId} ${props.stock !== null}`} {...props} /> : <p role="status" className="text-sm text-gray-600 dark:text-gray-400">Preparando movimiento…</p>;
}

interface MoveProps {
  userId: string;
  /** The pieces in this person's hand now. Null when the server may not tell even them. */
  hand: HandPiece[] | null;
  areas: Area[];
  /** Null for who may not see the inventory: pieces are picked up by scanning, never from the map. */
  stock: StockByRack | null;
  elsewhere: { place: string; units: number }[];
  canManageRacks: boolean;
}

function MoveList({ userId, hand: known, areas, stock, elsewhere, canManageRacks }: MoveProps) {
  const router = useRouter();
  const hand = known ?? [];
  const queue = usePickUpQueue(userId);
  const { getQueue } = queue;
  // What the answers said of each piece is inventory too, also some time after.
  const showsDetails = useInventoryTrust() && stock !== null;
  const scans = showsDetails ? queue.scans : queue.scans.map(withoutPickUpDetails);
  const [selected, setSelected] = useState<ReadonlySet<number> | null>(null);
  const [pending, setPending] = useState(() => readStored<PutDown>(STORED, userId));
  const [notice, setNotice] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const ticked = selected ? hand.filter(({ id }) => selected.has(id)) : hand.slice(0, MAX_MOVE);
  const checked = new Set(pending?.piece_ids ?? ticked.map(({ id }) => id));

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
    !!pending || isSaving || scans.some(({ state }) => state !== "done"),
    "Hay piezas sin guardar. ¿Salir de todos modos?"
  );

  const clearMessages = () => {
    setNotice(null);
    setProblems([]);
    setError(null);
  };

  const handleScan = (pieceId: number) => {
    if (pending || isSaving) return;
    clearMessages();
    getQueue().add(pieceId, "mano");
  };

  const pickUp = async (rack: Rack, pieceIds: number[]) => {
    if (pending || isSaving) return false;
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
    if (isSaving || (!pending && !ticked.length)) return false;
    const request = pending ?? {
      actor_id: userId,
      piece_ids: ticked.map(({ id }) => id),
      rack,
      scan_id: crypto.randomUUID(),
    };
    setIsSaving(true);
    writeStored(STORED, userId, request);
    const saved = await postJson<PutDownResponse>("/api/pieces/put-down", request);
    setIsSaving(false);

    if (!saved.ok && saved.retry) {
      setPending(request);
      setError(saved.message);
      playSound("alert");
      // Close the rack dialog. The only available action is this exact retry.
      return true;
    }
    writeStored(STORED, userId, null);
    setPending(null);
    if (!saved.ok) {
      setError(saved.message);
      playSound("alert");
      router.refresh();
      return true;
    }

    if (saved.value.result === "unknown_rack") {
      setError("Ese rack ya no está en la lista. Elige otro.");
      playSound("alert");
      router.refresh();
      return true;
    }

    const done = saved.value.pieces.filter(({ result }) => result === "put_down");
    const left = saved.value.pieces.filter(({ result }) => result !== "put_down");
    if (done.length > 0 && done.every(({ ubicacion }) => ubicacion === null)) {
      // Who may not see the inventory is not told the rack of origin.
      setNotice(
        request.rack === null
          ? `Regresaste ${countPieces(done.length)} a su rack de origen`
          : `Dejaste ${countPieces(done.length)} en ${request.rack}`
      );
    } else if (done.length > 0) {
      const totals = new Map<string, number>();
      for (const { ubicacion } of done) {
        if (ubicacion) totals.set(ubicacion, (totals.get(ubicacion) ?? 0) + 1);
      }
      setNotice([...totals].map(([name, count]) =>
        request.rack === null
          ? `Regresaste ${countPieces(count)} a su rack (${name})`
          : `Dejaste ${countPieces(count)} en ${name}`
      ).join(". "));
    }
    setProblems(
      left.map(({ id, result }) =>
        result === "no_rack"
          ? `${describeNumber(id)}: no se pudo identificar su rack. Elige dónde dejarla`
          : `${describeNumber(id)} ya no estaba en tu mano`
      )
    );
    playSound(left.length > 0 ? "alert" : "savedIn");
    setSelected(null);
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
        <Inventory>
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
        </Inventory>
      )}
      {error && (
        <div className="max-w-xl">
          <ErrorMessage>{error}</ErrorMessage>
        </div>
      )}

      {pending && (
        <section className="card max-w-xl space-y-3 p-4">
          <p>
            Movimiento pendiente de {countPieces(pending.piece_ids.length)} a {pending.rack ?? "su rack de origen"}.
            Reintenta para comprobar si se guardó.
          </p>
          <p className="break-words text-sm">{pending.piece_ids.map(describeNumber).join(", ")}</p>
          <button type="button" className="btn btn-primary btn-md" disabled={isSaving} onClick={() => putDown(pending.rack)}>
            Reintentar movimiento
          </button>
        </section>
      )}
      {hand.length > 0 ? (
        <section
          aria-labelledby="en-mano"
          className="max-w-xl space-y-3 rounded-xl border-2 border-dashed border-amber-400 bg-amber-50/60 p-4 dark:border-amber-400/60 dark:bg-amber-400/10"
        >
          <h3 id="en-mano" className="text-lg font-semibold text-gray-900 dark:text-white">
            En mano: {countPieces(hand.length)}
          </h3>
          {hand.length > MAX_MOVE && (
            <div className="space-y-2 text-sm">
              <p>Elegiste {checked.size} de {hand.length}. Máximo {MAX_MOVE} a la vez.</p>
              <button type="button" className="btn btn-md border" disabled={isSaving || !!pending}
                onClick={() => setSelected(ticked.length ? new Set() : null)}>
                {ticked.length ? "Desmarcar todas" : `Primeras ${MAX_MOVE}`}
              </button>
            </div>
          )}
          <ul className="divide-y divide-amber-200 dark:divide-amber-400/20">
            {hand.map((piece) => (
              <li key={piece.id} className="flex items-center gap-3 py-2">
                <input
                  id={`mano-${piece.id}`}
                  type="checkbox"
                  checked={checked.has(piece.id)}
                  disabled={isSaving || !!pending || (!checked.has(piece.id) && checked.size >= MAX_MOVE)}
                  onChange={() => {
                    const next = new Set(checked);
                    if (!next.delete(piece.id)) next.add(piece.id);
                    setSelected(next);
                  }}
                  className="h-5 w-5 flex-none accent-blue-600"
                />
                <label htmlFor={`mano-${piece.id}`} className="min-w-0 flex-auto cursor-pointer">
                  <span className="block break-words font-medium text-gray-900 dark:text-white">
                    {showsDetails && piece.etiquetado} {describeNumber(piece.id)}
                  </span>
                  {stock && (
                    <Inventory>
                      <span className="block break-words text-sm text-gray-600 dark:text-gray-400">
                        de {piece.fromRack ?? piece.fromHand ?? "un lugar sin registrar"}
                      </span>
                    </Inventory>
                  )}
                </label>
              </li>
            ))}
          </ul>
          {!pending && <p className="text-sm text-gray-700 dark:text-gray-200">Para dejarlas, toca el rack en el mapa.</p>}
          <button
            type="button"
            onClick={() => putDown(null)}
            disabled={isSaving || !!pending || ticked.length === 0}
            className="btn btn-md border border-gray-300 bg-white text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          >
            Regresarlas a su rack
          </button>
        </section>
      ) : (
        <p className="max-w-xl text-gray-700 dark:text-gray-200">
          {known === null
            ? "Tu cuenta no tiene un rol, así que aquí no aparecen las piezas que tienes en mano. Pide a un administrador que te asigne uno. Para dejar una pieza, escanéala en Entrada."
            : stock
              ? "No tienes piezas en mano. Escanea las que levantes, o toca un rack para elegirlas."
              : "No tienes piezas en mano. Escanea las que levantes."}
        </p>
      )}

      <div className="max-w-xl space-y-4">
        <Scanner
          paused={isSaving || !!pending}
          onScan={handleScan}
          onUnknown={(kind) => {
            setProblems([refusedCodeMessage(kind, branding.productName)]);
            playSound("alert");
          }}
        />
        {!pending && <TypedPiece onScan={handleScan} />}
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

      {!pending && (
        <RackManager
          areas={areas}
          stock={stock}
          elsewhere={elsewhere}
          canManage={canManageRacks}
          moving={{ handCount: ticked.length, onPickUp: pickUp, onPutDown: putDown }}
        />
      )}
    </div>
  );
}

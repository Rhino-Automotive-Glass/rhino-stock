"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getJson } from "@/app/lib/pieces/client";
import { normalizeRack } from "@/app/lib/pieces/labels";
import { describeAlert, describeNumber, describeScan } from "@/app/lib/pieces/text";
import type { Area } from "@/app/lib/racks/areas";
import type { StockPiece } from "@/types/pieces";
import { ScanAlert } from "./ScanAlert";
import { Scanner, playSound } from "./Scanner";
import { TypedPiece } from "./TypedPiece";
import { useLeaveWarning } from "./useLeaveWarning";
import { useScanQueue } from "./useScanQueue";

const toneClass = {
  ok: "text-green-700 dark:text-green-300",
  alert: "text-amber-700 dark:text-amber-300",
  error: "text-red-700 dark:text-red-300 font-semibold",
  waiting: "text-gray-500 dark:text-gray-400",
};

// The person is waiting in front of the label. Without an answer by then, the
// question shows only the number.
const LOOKUP_MS = 5000;

/** "Add this piece?" Nothing is sent until the person says yes. */
interface Question {
  pieceId: number;
  /** The rack chosen when it was scanned, whatever is chosen now. */
  rack: string;
  /** Null when the product could not be looked up. */
  etiquetado: string | null;
  /** The product was looked up, or could not be. */
  isReady: boolean;
}

export function ScanIn({
  areas,
  canManageRacks,
  userId,
}: {
  areas: Area[];
  canManageRacks: boolean;
  userId: string;
}) {
  const router = useRouter();
  const [rack, setRack] = useState<string | null>(null);
  const [isChoosingRack, setIsChoosingRack] = useState(true);
  const [sawUnknownCode, setSawUnknownCode] = useState(false);
  const { scans, getQueue } = useScanQueue(userId);
  // Oldest first: two labels can be in the white frame together.
  const [questions, setQuestions] = useState<Question[]>([]);
  const [openDialog, setOpenDialog] = useState<string | null>(null);

  const announced = useRef<Map<string, "ok" | "alert">>(null);
  useEffect(() => {
    // Scans already in the list when the page opens were heard before.
    const isFirstLook = announced.current === null;
    announced.current ??= new Map();
    for (const scan of scans) {
      const { tone } = describeScan(scan);
      if (tone === "waiting" || scan.isAlertClosed) continue;
      const sound = tone === "ok" ? "ok" : "alert";
      if (announced.current.get(scan.scanId) === sound) continue;
      announced.current.set(scan.scanId, sound);
      if (!isFirstLook) playSound(sound === "ok" ? "savedIn" : "alert");
    }
  }, [scans]);

  useLeaveWarning(
    scans.some(({ state }) => state !== "done"),
    "Hay piezas sin guardar. ¿Salir de todos modos?"
  );

  // One at a time, oldest first. The one that is open stays until it is answered:
  // another one taking its place would get the tap meant for this one.
  const question = questions.at(0);
  const dialogs = scans
    .filter((scan) => scan.response && describeAlert(scan.pieceId, scan.response) && !scan.isAlertClosed)
    .map(({ scanId }) => scanId)
    .reverse();
  if (question?.isReady) dialogs.push(`question-${question.pieceId}`);
  const dialog = openDialog !== null && dialogs.includes(openDialog) ? openDialog : (dialogs.at(0) ?? null);
  if (dialog !== openDialog) setOpenDialog(dialog);

  const alerting = scans.find(({ scanId }) => scanId === dialog);
  const alert = alerting?.response && describeAlert(alerting.pieceId, alerting.response);
  const closeAlert = () => alerting && getQueue().closeAlert(alerting.scanId);

  const confirmAs = (confirm: "move" | "return", label: string) => ({
    label,
    onClick: () => {
      closeAlert();
      if (alerting) getQueue().add(alerting.pieceId, alerting.rack, confirm);
    },
  });
  const alertAction =
    alerting?.response?.result === "duplicate_other_rack"
      ? confirmAs("move", `Mover a ${alerting.rack}`)
      : alerting?.response?.result === "already_out"
        ? confirmAs("return", "Regresar al stock")
        : undefined;

  const closeQuestion = (pieceId: number) =>
    setQuestions((asked) => asked.filter((question) => question.pieceId !== pieceId));

  const handleScan = async (pieceId: number) => {
    if (rack === null) return;
    playSound("scannedIn");

    // The person already said yes and it is still being saved. A "no" now could
    // not stop it, so it is not asked again.
    if (scans.some((scan) => scan.state !== "done" && scan.pieceId === pieceId && scan.rack === rack)) {
      return getQueue().add(pieceId, rack);
    }

    setQuestions((asked) => [...asked, { pieceId, rack, etiquetado: null, isReady: false }]);
    const found = await getJson<{ piece: StockPiece }>(`/api/pieces/${pieceId}`, fetch, LOOKUP_MS);
    const piece = found.ok ? found.value.piece : null;

    // Only a label that was never scanned can be added. For any other, sending
    // the scan changes nothing: it gets the alert that says where the piece is.
    if (piece && piece.status !== "printed") {
      closeQuestion(pieceId);
      return getQueue().add(pieceId, rack);
    }
    setQuestions((asked) =>
      asked.map((question) =>
        question.pieceId === pieceId
          ? { ...question, etiquetado: piece?.etiquetado ?? null, isReady: true }
          : question
      )
    );
  };
  // Pieces, not scans: one that was added and then moved is still one.
  const savedCount = new Set(
    scans.filter((scan) => describeScan(scan).tone === "ok").map(({ pieceId }) => pieceId)
  ).size;

  return (
    <div className="space-y-6 max-w-xl mx-auto">
      {isChoosingRack || rack === null ? (
        <RackChooser
          areas={areas}
          canManageRacks={canManageRacks}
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
            onClick={() => {
              setIsChoosingRack(true);
              router.refresh(); // racks added or renamed since the page was opened
            }}
            className="btn px-4 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
          >
            Cambiar
          </button>
        </div>
      )}

      {rack !== null && (
        <>
          <Scanner
            paused={dialog !== null || questions.length > 0 || sawUnknownCode || isChoosingRack}
            onScan={handleScan}
            onUnknown={() => {
              setSawUnknownCode(true);
              playSound("alert");
            }}
          />
          {question && !question.isReady && (
            <p role="status" className="text-sm text-gray-500 dark:text-gray-400">
              Buscando {describeNumber(question.pieceId)}…
            </p>
          )}
          {!isChoosingRack && <TypedPiece onScan={handleScan} disabled={questions.length > 0} />}
        </>
      )}

      {(rack !== null || scans.length > 0) && (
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
                      onClick={() => getQueue().retry(scan.scanId)}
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
      )}

      {alert ? (
        <ScanAlert
          key={dialog}
          title={alert.title}
          detail={alert.detail}
          action={alertAction}
          onClose={closeAlert}
        />
      ) : question && dialog !== null ? (
        <ScanAlert
          key={dialog}
          isQuestion
          title={`¿Agregar ${question.etiquetado ? `${question.etiquetado} ` : ""}${describeNumber(question.pieceId)} al rack ${question.rack}?`}
          action={{
            label: "Sí",
            onClick: () => {
              closeQuestion(question.pieceId);
              getQueue().add(question.pieceId, question.rack);
            },
          }}
          closeLabel="No"
          onClose={() => closeQuestion(question.pieceId)}
        />
      ) : (
        sawUnknownCode && (
          <ScanAlert
            title="Este código no es una etiqueta de Primeko Stock"
            onClose={() => setSawUnknownCode(false)}
          />
        )
      )}
    </div>
  );
}

// "A 14" and "a14" find each other while searching, but stay two racks.
const searchable = (text: string) => text.replace(/\s/g, "").toUpperCase();

function RackChooser({
  areas,
  canManageRacks,
  onChoose,
}: {
  areas: Area[];
  canManageRacks: boolean;
  onChoose: (rack: string) => void;
}) {
  const [text, setText] = useState("");
  const typed = normalizeRack(text);
  const matches = areas
    .map((area) => ({ ...area, racks: area.racks.filter(({ name }) => searchable(name).includes(searchable(text))) }))
    .filter(({ racks }) => racks.length > 0);
  const isListed = matches.some(({ racks }) => racks.some(({ name }) => name === typed));

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (typed !== null && isListed) onChoose(typed);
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
      <button type="submit" disabled={!isListed} className="btn btn-primary btn-md w-full">
        Usar este rack
      </button>
      {matches.length === 0 && (
        <p role="status" className="text-gray-700 dark:text-gray-200">
          {typed === null ? "Todavía no hay racks. " : "Ese rack no está en la lista. "}
          {canManageRacks ? (
            <>
              Agrégalo en{" "}
              <Link href="/racks" className="font-medium text-blue-600 dark:text-blue-400 underline">
                Racks
              </Link>
              .
            </>
          ) : (
            "Pide a un administrador que lo agregue."
          )}
        </p>
      )}
      <div className="space-y-4 max-h-80 overflow-y-auto">
        {matches.map((area) => (
          <div key={area.id} role="group" aria-label={`Área ${area.name}`} className="space-y-2">
            <p aria-hidden="true" className="text-sm font-medium text-gray-600 dark:text-gray-400">
              Área {area.name}
            </p>
            <div className="flex flex-wrap gap-2">
              {area.racks.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChoose(name)}
                  className="btn px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </form>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getJson } from "@/app/lib/pieces/client";
import { describeAlert, describeNumber, describeScan, withoutDetails } from "@/app/lib/pieces/text";
import { branding } from "@/app/lib/deployment";
import { refusedCodeMessage } from "@/app/lib/pieces/scan-messages";
import type { Area } from "@/app/lib/racks/areas";
import type { StockByRack } from "@/app/lib/racks/stock";
import type { StockPiece } from "@/types/pieces";
import { useInventoryCheck, useInventoryTrust } from "@/components/access/InventoryGuard";
import { RackDialog } from "@/components/racks/RackDialog";
import { RackManager } from "@/components/racks/RackManager";
import { CorrectProduct } from "./CorrectProduct";
import { NewPiece } from "./NewPiece";
import { ReprintButton } from "./ReprintButton";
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
  productCodeId: string | null;
  /** The product was looked up, or could not be. */
  isReady: boolean;
}

export function ScanIn({
  areas,
  stock,
  elsewhere,
  initialRack,
  canPrint,
  canManageRacks,
  userId,
}: {
  areas: Area[];
  /**
   * What each rack holds, for the map. Null for who may not see the inventory:
   * they add pieces by number, and are told only what happened with each.
   */
  stock: StockByRack | null;
  /** Counted units in places that are not racks of the list. */
  elsewhere: { place: string; units: number }[];
  /** Chosen already, coming back from printing a label. Always a listed rack. */
  initialRack: string | null;
  canPrint: boolean;
  canManageRacks: boolean;
  userId: string;
}) {
  const router = useRouter();
  const [rack, setRack] = useState<string | null>(initialRack);
  const [isChoosingRack, setIsChoosingRack] = useState(initialRack === null);
  const [isLookingIn, setIsLookingIn] = useState(false);
  // The label shows another product: the person is choosing the right one.
  const [correcting, setCorrecting] = useState<number | null>(null);
  // Pieces corrected here, whose sticker still shows the old product.
  const [corrected, setCorrected] = useState<Set<number>>(() => new Set());
  const rackId = areas.flatMap(({ racks }) => racks).find(({ name }) => name === rack)?.id;
  // A refused code (not a label, or another installation's) waiting to be acknowledged.
  const [sawUnknownCode, setSawUnknownCode] = useState<"unknown" | "foreign" | null>(null);
  const canView = stock !== null;
  const queue = useScanQueue(userId);
  const { getQueue } = queue;
  // What the answers said of each piece is inventory too, also some time after.
  const showsDetails = useInventoryTrust() && canView;
  const checkAccess = useInventoryCheck();
  const scans = showsDetails ? queue.scans : queue.scans.map(withoutDetails);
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

  const closeQuestion = (pieceId: number) => {
    setCorrecting((current) => (current === pieceId ? null : current));
    setQuestions((asked) => asked.filter((question) => question.pieceId !== pieceId));
  };

  const handleScan = async (pieceId: number) => {
    if (rack === null) return;
    playSound("scannedIn");

    // The person already said yes and it is still being saved. A "no" now could
    // not stop it, so it is not asked again.
    if (scans.some((scan) => scan.state !== "done" && scan.pieceId === pieceId && scan.rack === rack)) {
      return getQueue().add(pieceId, rack);
    }

    // There is nothing to look up without the permission: the question has the number only.
    setQuestions((asked) => [...asked, { pieceId, rack, etiquetado: null, productCodeId: null, isReady: !canView }]);
    if (!canView) return;
    const found = await getJson<{ piece: StockPiece }>(`/api/pieces/${pieceId}`, fetch, LOOKUP_MS);
    const piece = found.ok ? found.value.piece : null;
    if (!found.ok && !found.retry) checkAccess();

    // Only a label that was never scanned can be added. For any other, sending
    // the scan changes nothing: it gets the alert that says where the piece is.
    if (piece && piece.status !== "printed") {
      closeQuestion(pieceId);
      return getQueue().add(pieceId, rack);
    }
    setQuestions((asked) =>
      asked.map((question) =>
        question.pieceId === pieceId
          ? {
              ...question,
              etiquetado: piece?.etiquetado ?? null,
              productCodeId: piece?.product_code_id ?? null,
              isReady: true,
            }
          : question
      )
    );
  };
  // Pieces, not scans: one that was added and then moved is still one.
  const savedCount = new Set(
    scans.filter((scan) => describeScan(scan).tone === "ok").map(({ pieceId }) => pieceId)
  ).size;

  return (
    <div className={isChoosingRack || rack === null ? "space-y-6" : "grid items-start gap-4 lg:grid-cols-2"}>
      {isChoosingRack || rack === null ? (
        <RackManager
          areas={areas}
          stock={stock}
          elsewhere={elsewhere}
          canManage={canManageRacks}
          onChoose={(chosen) => {
            setRack(chosen);
            setIsChoosingRack(false);
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-900/20 lg:col-span-2">
            <p className="text-lg font-semibold break-words text-gray-900 dark:text-white">Rack: {rack}</p>
            <div className="flex gap-2">
              {canView && rackId !== undefined && (
                <button
                  type="button"
                  aria-label={`Ver lo que hay en ${rack}`}
                  onClick={() => setIsLookingIn(true)}
                  className="btn min-h-11 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
                >
                  Ver contenido
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsChoosingRack(true);
                  router.refresh(); // racks added or renamed, and pieces added, since the page was opened
                }}
                className="btn min-h-11 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
              >
                Cambiar
              </button>
            </div>
          </div>
          {canView && isLookingIn && rackId !== undefined && (
            <RackDialog rackId={rackId} name={rack} canView={canView} onClose={() => setIsLookingIn(false)} />
          )}
          {canPrint && <NewPiece key={`${userId}:${rack}`} rack={rack} userId={userId} />}
        </>
      )}

      {rack !== null && (
        <section aria-labelledby="ya-etiquetada" className={isChoosingRack ? "hidden" : `card min-w-0 space-y-4 p-4 sm:p-5 ${canPrint ? "" : "lg:col-span-2"}`}>
          <div>
            <h3 id="ya-etiquetada" className="font-semibold text-gray-900 dark:text-white">
              ¿Ya tiene etiqueta? Escanéala
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400">Con la cámara, o escribe su número.</p>
          </div>
          <Scanner
            paused={dialog !== null || questions.length > 0 || sawUnknownCode !== null || isChoosingRack}
            onScan={handleScan}
            onUnknown={(kind) => {
              setSawUnknownCode(kind);
              playSound("alert");
            }}
          />
          {question && !question.isReady && (
            <p role="status" className="text-sm text-gray-500 dark:text-gray-400">
              Buscando {describeNumber(question.pieceId)}…
            </p>
          )}
          {!isChoosingRack && <TypedPiece onScan={handleScan} disabled={questions.length > 0} />}
        </section>
      )}

      {(rack !== null || scans.length > 0) && (
        <section className="card min-w-0 p-4 sm:p-5 lg:col-span-2">
          <h3 id="escaneadas" className="text-sm font-medium text-gray-700 dark:text-gray-200">
            Escaneadas
          </h3>
          <p role="status" className="mt-1 font-medium tabular-nums text-gray-700 dark:text-gray-200">
            {savedCount} {savedCount === 1 ? "pieza guardada" : "piezas guardadas"}
          </p>
          {scans.length === 0 && <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">Aún no has escaneado etiquetas en esta sesión.</p>}
          <ul aria-labelledby="escaneadas" className="mt-2 divide-y divide-gray-200 dark:divide-gray-700">
            {scans.map((scan) => {
              const { tone, text } = describeScan(scan);
              const wasCorrected = tone === "ok" && corrected.has(scan.pieceId);
              return (
                <li key={scan.scanId} className={`py-3 flex items-center justify-between gap-4 ${toneClass[tone]}`}>
                  <span className="min-w-0 break-words">
                    {text}
                    {wasCorrected && ". Etiqueta corregida, reimprímela"}
                  </span>
                  {wasCorrected && (
                    <ReprintButton
                      pieceId={scan.pieceId}
                      rack={scan.rack}
                      className="btn px-3 py-2 text-sm border border-current"
                    />
                  )}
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
      ) : question && dialog !== null && correcting === question.pieceId ? (
        <ScanAlert
          key={`${dialog}-correcting`}
          isQuestion
          title={`¿Qué producto es ${describeNumber(question.pieceId)}?`}
          detail={`${showsDetails && question.etiquetado ? `La etiqueta dice ${question.etiquetado}. ` : ""}Elige el producto correcto: se corrige y se agrega a ${question.rack}.`}
          closeLabel="Cancelar"
          onClose={() => closeQuestion(question.pieceId)}
        >
          <CorrectProduct
            piece={{
              id: question.pieceId,
              etiquetado: question.etiquetado,
              product_code_id: question.productCodeId,
            }}
            submitLabel={() => `Corregir y agregar a ${question.rack}`}
            onCorrected={() => {
              closeQuestion(question.pieceId);
              setCorrected((pieces) => new Set(pieces).add(question.pieceId));
              getQueue().add(question.pieceId, question.rack);
            }}
          />
        </ScanAlert>
      ) : question && dialog !== null ? (
        <ScanAlert
          key={dialog}
          isQuestion
          title={`¿Agregar ${showsDetails && question.etiquetado ? `${question.etiquetado} ` : ""}${describeNumber(question.pieceId)} al rack ${question.rack}?`}
          action={{
            label: "Sí",
            onClick: () => {
              closeQuestion(question.pieceId);
              getQueue().add(question.pieceId, question.rack);
            },
          }}
          secondary={{ label: "Es otro producto", onClick: () => setCorrecting(question.pieceId) }}
          closeLabel="No"
          onClose={() => closeQuestion(question.pieceId)}
        />
      ) : (
        sawUnknownCode && (
          <ScanAlert
            title={refusedCodeMessage(sawUnknownCode, branding.productName)}
            onClose={() => setSawUnknownCode(null)}
          />
        )
      )}
    </div>
  );
}

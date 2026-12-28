"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { useLeaveWarning } from "@/components/pieces/useLeaveWarning";
import { timeLabel } from "@/app/lib/movements/movements";
import { sendFile } from "@/app/lib/pieces/client";
import { readProblem } from "@/app/lib/products/client";
import { describeLosses, describeResult } from "@/app/lib/products/import/describe";
import { describeFileProblem } from "@/app/lib/products/import/problems";
import type { FileProblemCode, ImportPreview, ImportReceipt, ProductLimits } from "@/types/products";
import { ImportReview } from "./ImportReview";
import { ProductDialog, secondaryButton } from "./ProductDialog";
import { ProductText } from "./ProductText";
import { SessionGate } from "./SessionGate";
import { useImportConfirm } from "./useImportConfirm";
import { useSessionGuard } from "./useSessionGuard";

type Step = { kind: "choose" } | { kind: "review"; preview: ImportPreview } | { kind: "done"; receipt: ImportReceipt };

const CANCELLED = "Se canceló la revisión. No se importó nada.";
const TOO_LATE = "Ya no se podía cancelar: esta importación ya se había hecho.";
const NEVER_DONE = "Esa importación no se hizo, y ya no se hará. Para importar el archivo, revísalo otra vez.";

const formatOf = (name: string) => /\.(csv|xlsx)$/i.exec(name)?.[1].toLowerCase();
const fileProblem = (code: FileProblemCode, details = {}) => describeFileProblem({ code, details });

/**
 * Imports products from a file: choose it, review what it would do, confirm,
 * and the receipt. The server reads the file; this page never does. The file
 * and its review live only here, never in the browser's storage: on a shared
 * device the next person must not find them.
 *
 * Two different things are cancelled: a file that is still being read, which
 * only stops waiting, and a finished review, which the server has to forget.
 * The second is never called done before the server says so.
 */
export function ProductImport({ userId, limits }: { userId: string; limits: ProductLimits }) {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [file, setFile] = useState<File | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // How the last import or review ended, above what comes next.
  const [notice, setNotice] = useState<string | null>(null);
  // Why nobody knows whether the review, or the one without an answer, was cancelled.
  const [uncancelled, setUncancelled] = useState<string | null>(null);
  const [locked, setLocked] = useState<string | null>(null);
  const reading = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const told = useRef<HTMLParagraphElement>(null);

  const importing = useImportConfirm(userId);
  const { deny, pending } = importing;
  const isConfirming = importing.sending === "confirm";
  const isWithdrawing = importing.sending === "withdraw";
  const lock = useCallback((message: string) => {
    deny();
    reading.current?.abort();
    setLocked(message);
    setStep({ kind: "choose" });
    setFile(null);
    setIsAsking(false);
    setNotice(null);
    setUncancelled(null);
  }, [deny]);
  const guard = useSessionGuard(userId, true, lock);
  useLeaveWarning(
    importing.sending !== null,
    isWithdrawing
      ? "¿Salir ahora? Todavía no sabemos si se canceló."
      : "¿Salir ahora? Todavía no sabemos si se importó."
  );

  useEffect(() => () => reading.current?.abort(), []);
  // To what is new on the page: the review or the receipt.
  useEffect(() => {
    if (step.kind !== "choose") heading.current?.focus();
  }, [step]);
  useEffect(() => {
    if (notice) told.current?.focus();
  }, [notice]);

  /** Back to choosing a file. Only this page: what the server keeps is `withdraw`'s business. */
  const restart = (ended: string | null = null) => {
    setStep({ kind: "choose" });
    setFile(null);
    setProblem(null);
    setIsAsking(false);
    setNotice(ended);
    setUncancelled(null);
    importing.clearProblem();
  };
  const finish = (receipt: ImportReceipt, ended: string | null = null) => {
    setIsAsking(false);
    setFile(null);
    setNotice(ended);
    setUncancelled(null);
    setStep({ kind: "done", receipt });
  };

  const review = async (chosen: File) => {
    setStep({ kind: "choose" });
    setIsAsking(false);
    setProblem(null);
    setNotice(null);
    importing.clearProblem();
    const format = formatOf(chosen.name);
    if (!format) return setProblem(fileProblem("wrong_type"));
    if (chosen.size > limits.max_bytes) return setProblem(fileProblem("too_large", { max: limits.max_bytes }));

    reading.current?.abort();
    const { signal } = (reading.current = new AbortController());
    setIsReading(true);
    // Read again every time. It fails if the file was saved after it was chosen.
    const bytes = await chosen.arrayBuffer().catch(() => null);
    if (signal.aborted) return;
    if (!bytes) {
      setIsReading(false);
      setFile(null);
      input.current!.value = "";
      return setProblem("El archivo cambió desde que lo elegiste. Elígelo otra vez.");
    }
    const saved = await sendFile<ImportPreview>(
      `/api/products/import/preview?actor_id=${userId}&format=${format}`, bytes, signal);
    if (signal.aborted) return;
    setIsReading(false);
    if (saved.ok) return setStep({ kind: "review", preview: saved.value });
    const found = readProblem(saved);
    if (found.kind === "locked") lock(found.message);
    else setProblem(found.kind === "retry" ? `${found.message}. No se importó nada: toca «Revisar archivo» otra vez.` : found.message);
  };

  const cancelReading = () => {
    reading.current?.abort();
    setIsReading(false);
  };

  const confirm = async (preview?: ImportPreview) => {
    setUncancelled(null);
    const ended = await importing.confirm(preview && { preview_id: preview.preview_id!, digest: preview.digest! });
    if (ended?.kind === "done") finish(ended.receipt);
    if (ended?.kind === "locked") lock(ended.message);
  };

  const withdraw = async (previewId: string, words: { withdrawn?: string; late: string | null }) => {
    const ended = await importing.withdraw(previewId);
    if (!ended) return;
    setUncancelled(ended.kind === "unknown" ? ended.message : null);
    if (ended.kind === "withdrawn") restart(words.withdrawn ?? ended.message ?? CANCELLED);
    if (ended.kind === "done") finish(ended.receipt, words.late);
    if (ended.kind === "locked") lock(ended.message);
  };
  const cancelReview = ({ preview_id }: ImportPreview) => {
    // With errors there is nothing to confirm, and the server kept nothing.
    if (preview_id) withdraw(preview_id, { late: TOO_LATE });
    else restart();
  };

  const isUnknown = importing.problem?.kind === "retry";
  const closeQuestion = () => {
    if (isConfirming) return;
    // Without an answer, it goes on under "sin respuesta", and not as a review.
    if (isUnknown) restart();
    else {
      setIsAsking(false);
      importing.clearProblem();
    }
  };

  return (
    <>
      <SessionGate guard={guard} locked={locked}>
        <Link href="/productos" prefetch={false} className="inline-block font-medium text-blue-600 underline dark:text-blue-400">
          Volver a Productos
        </Link>

        {notice && step.kind !== "review" && (
          <p ref={told} role="status" tabIndex={-1} className="card p-4 font-medium">{notice}</p>
        )}

        {step.kind === "choose" && pending && !isAsking && (
          <section aria-labelledby="sin-respuesta" className="card space-y-4 p-6">
            <h3 id="sin-respuesta" className="text-lg font-semibold">Una importación quedó sin respuesta</h3>
            <p>
              {pending.isDenied
                ? "Después de enviarla, tu sesión se cerró o tu cuenta perdió el permiso. Toca «Comprobar»: si ya se hizo, ves su resultado. Si no se hizo, se cancela: no se importa nada y revisas el archivo otra vez."
                : "Toca «Comprobar»: si ya se hizo, ves su resultado y no se repite. Si no llegó, se hace ahora, con los datos que ya habías revisado."}
            </p>
            <Reference id={pending.requestId} />
            {(importing.problem || uncancelled) && (
              <ErrorMessage>{importing.problem?.message ?? uncancelled}. Sigue sin respuesta: intenta otra vez.</ErrorMessage>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => (pending.isDenied ? withdraw(pending.previewId, { withdrawn: NEVER_DONE, late: null }) : confirm())}
                aria-disabled={importing.sending !== null}
                className="btn btn-primary btn-md"
              >
                {isConfirming || (pending.isDenied && isWithdrawing) ? "Comprobando…" : "Comprobar"}
              </button>
              {!pending.isDenied && (
                <button
                  type="button"
                  onClick={() => withdraw(pending.previewId, { withdrawn: NEVER_DONE, late: TOO_LATE })}
                  aria-disabled={importing.sending !== null}
                  className={secondaryButton}
                >
                  {isWithdrawing ? "Cancelando…" : "Cancelar la importación"}
                </button>
              )}
            </div>
          </section>
        )}

        {step.kind === "choose" && !pending && (
          <>
            <Preparation limits={limits} />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (isReading) return;
                if (file) review(file);
                else setProblem("Primero elige un archivo.");
              }}
              className="card space-y-4 p-6"
            >
              <h3 className="text-lg font-semibold">2. Elige el archivo</h3>
              <div className="space-y-1">
                <label htmlFor="archivo" className="block text-sm font-medium text-gray-700 dark:text-gray-200">
                  Archivo de Excel (.xlsx) o CSV
                </label>
                <input
                  ref={input}
                  id="archivo"
                  type="file"
                  accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  disabled={isReading}
                  aria-describedby="archivo-limites"
                  // So that choosing the same file again, corrected, counts as a change.
                  onClick={(event) => { event.currentTarget.value = ""; }}
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setProblem(null);
                    setNotice(null);
                    importing.clearProblem();
                  }}
                  // Its own button speaks the language of the browser; the label below is the button.
                  className="peer sr-only"
                />
                <p className="flex flex-wrap items-center gap-3 peer-focus-visible:[&_label]:outline-2 peer-focus-visible:[&_label]:outline-offset-2 peer-focus-visible:[&_label]:outline-blue-600">
                  {file && <span className="font-semibold"><ProductText text={file.name} /></span>}
                  {!isReading && (
                    <label htmlFor="archivo" className={`${secondaryButton} cursor-pointer`}>
                      {file ? "Elegir otro" : "Elegir archivo"}
                    </label>
                  )}
                </p>
                <p id="archivo-limites" className="text-sm text-gray-500 dark:text-gray-400">
                  Hasta {limits.max_rows.toLocaleString("es-MX")} productos y {limits.max_bytes / 1_000_000} MB. El archivo no se guarda.
                </p>
              </div>
              {(problem || importing.problem) && <ErrorMessage>{problem ?? importing.problem!.message}</ErrorMessage>}
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" aria-disabled={isReading} className="btn btn-primary btn-md">
                  {isReading ? "Revisando…" : "Revisar archivo"}
                </button>
                {isReading && <button type="button" onClick={cancelReading} className={secondaryButton}>Cancelar</button>}
                <p role="status" className="sr-only">{isReading && "Revisando el archivo"}</p>
              </div>
            </form>
          </>
        )}

        {step.kind === "review" && (
          <section aria-labelledby="revision" className="space-y-4">
            <h3 id="revision" ref={heading} tabIndex={-1} className="text-lg font-semibold">
              3. Revisa <ProductText text={file?.name ?? ""} />
            </h3>
            {uncancelled ? (
              <ErrorMessage>
                {uncancelled}. No sabemos si la revisión se canceló. Toca «Cancelar otra vez». Si no se puede, sal: vence sola a
                las {timeLabel(step.preview.expires_at!)} y después nadie puede importarla.
              </ErrorMessage>
            ) : (
              <ReviewVerdict preview={step.preview} />
            )}
            <div className="flex flex-wrap gap-2">
              {!uncancelled && step.preview.valid && step.preview.totals.create + step.preview.totals.update > 0 && (
                <button
                  type="button"
                  onClick={() => !isWithdrawing && setIsAsking(true)}
                  aria-disabled={isWithdrawing}
                  className="btn btn-primary btn-md"
                >
                  Importar…
                </button>
              )}
              <button
                type="button"
                onClick={() => cancelReview(step.preview)}
                aria-disabled={isWithdrawing}
                className={uncancelled ? "btn btn-primary btn-md" : secondaryButton}
              >
                {!step.preview.valid
                  ? "Elegir el archivo corregido"
                  : isWithdrawing ? "Cancelando…" : uncancelled ? "Cancelar otra vez" : "Cancelar"}
              </button>
              {uncancelled && !isWithdrawing && (
                <button
                  type="button"
                  onClick={() => restart(`No sabemos si la revisión se canceló. Vence sola a las ${timeLabel(step.preview.expires_at!)}.`)}
                  className={secondaryButton}
                >
                  Salir sin cancelar
                </button>
              )}
            </div>
            <ImportReview preview={step.preview} limits={limits} />
          </section>
        )}

        {step.kind === "done" && (
          <section aria-labelledby="recibo" className="card space-y-4 p-6">
            <h3 id="recibo" ref={heading} tabIndex={-1} className="text-lg font-semibold">
              {step.receipt.result === "applied" ? "Importación terminada" : "No había nada que cambiar"}
            </h3>
            <Totals totals={step.receipt.totals} />
            <Reference id={step.receipt.reference} at={step.receipt.confirmed_at} />
            <div className="flex flex-wrap gap-2">
              <Link href="/productos" prefetch={false} className="btn btn-primary btn-md">Ver los productos</Link>
              <button type="button" onClick={() => restart()} className={secondaryButton}>Importar otro archivo</button>
            </div>
          </section>
        )}
      </SessionGate>

      {isAsking && step.kind === "review" && !locked && (
        <ProductDialog title="¿Importar estos productos?" isHidden={guard.trust !== "ok"} onClose={closeQuestion}>
          <Totals totals={step.preview.totals} />
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Se importa todo o nada. Los productos que no están en el archivo no cambian.
          </p>
          {importing.problem && (
            <ErrorMessage>
              {isUnknown
                ? `${importing.problem.message}. No sabemos si se importó. Toca «Reintentar»: si ya se había importado, no se repite.`
                : importing.problem.message}
            </ErrorMessage>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={closeQuestion} aria-disabled={isConfirming} className={secondaryButton}>
              {isUnknown ? "Cerrar" : "Cancelar"}
            </button>
            {importing.problem?.kind === "review" && file ? (
              <button type="button" onClick={() => review(file)} className="btn btn-primary btn-md">
                Revisar otra vez
              </button>
            ) : (
              <button type="button" onClick={() => confirm(step.preview)} aria-disabled={isConfirming} className="btn btn-primary btn-md">
                {isConfirming ? "Importando…" : isUnknown ? "Reintentar" : "Sí, importar"}
              </button>
            )}
          </div>
        </ProductDialog>
      )}
    </>
  );
}

function ReviewVerdict({ preview: { valid, totals, expires_at } }: { preview: ImportPreview }) {
  if (!valid) {
    return (
      <ErrorMessage>
        {totals.invalid === 1 ? "Una fila tiene errores." : `${totals.invalid.toLocaleString("es-MX")} filas tienen errores.`}{" "}
        No se puede importar nada hasta corregirlos en el archivo. Corrígelo, guárdalo y vuelve a elegirlo.
      </ErrorMessage>
    );
  }
  if (totals.create + totals.update === 0) {
    return <p role="status">El catálogo ya tiene estos mismos datos: no hay nada que importar.</p>;
  }
  return (
    <p role="status">
      Todavía no se importó nada. Revisa los cambios y confirma antes de las {timeLabel(expires_at!)}; después hay que
      revisar el archivo otra vez.
    </p>
  );
}

/** What a batch does or did. "De los que cambian" is part of the line before it, not more products. */
function Totals({ totals }: { totals: ImportPreview["totals"] }) {
  const losses = describeLosses(totals);
  return (
    <div className="space-y-2">
      <p className="font-medium">{describeResult(totals) || "Ningún producto nuevo ni cambiado"}.</p>
      {totals.unchanged > 0 && <p className="text-sm">{totals.unchanged.toLocaleString("es-MX")} sin cambios.</p>}
      {losses.length > 0 && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm dark:border-red-800 dark:bg-red-900/30">
          <p className="font-semibold">De los que cambian:</p>
          <ul className="list-inside list-disc">{losses.map((text) => <li key={text}>{text}.</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function Reference({ id, at }: { id: string; at?: string }) {
  return (
    <p className="text-sm text-gray-600 dark:text-gray-300">
      Folio: <span className="font-mono [overflow-wrap:anywhere]">{id}</span>
      {at && ` · ${timeLabel(at)}`}
    </p>
  );
}

function Preparation({ limits }: { limits: ProductLimits }) {
  const template = "/plantillas/importar-productos";
  return (
    <section aria-labelledby="preparar" className="card space-y-4 p-6">
      <h3 id="preparar" className="text-lg font-semibold">1. Prepara el archivo</h3>
      <div className="flex flex-wrap gap-2">
        <a href={`${template}.xlsx`} download className={secondaryButton}>Descargar plantilla de Excel</a>
        <a href={`${template}.csv`} download className={secondaryButton}>Descargar plantilla CSV</a>
      </div>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        En Excel usa la plantilla de Excel: al abrir un CSV, Excel quita los ceros a la izquierda. El CSV es para archivos
        que salen de otro sistema.
      </p>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[6rem_minmax(0,1fr)]">
        <dt className="font-mono font-semibold">sku</dt>
        <dd>
          El código, hasta {limits.sku_length} caracteres. <strong>000123 y 123 son dos productos distintos.</strong> Si el
          código ya existe, la fila cambia ese producto; si no, lo agrega.
        </dd>
        <dt className="font-mono font-semibold">name</dt>
        <dd>El nombre, hasta {limits.name_length} caracteres. Vacío: el producto queda sin nombre.</dd>
        <dt className="font-mono font-semibold">barcode</dt>
        <dd>El código de barras, hasta {limits.barcode_length} caracteres. Vacío: el producto queda sin código de barras.</dd>
        <dt className="font-mono font-semibold">active</dt>
        <dd><strong>sí</strong> = activo, <strong>no</strong> = inactivo. Ninguna otra palabra, y no puede quedar vacío.</dd>
      </dl>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        Los productos que no están en el archivo no cambian. Si algo está mal, la revisión dice la fila y qué corregir, y no
        se importa nada hasta que todo esté bien.
      </p>
    </section>
  );
}

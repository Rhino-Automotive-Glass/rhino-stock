"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { useLeaveWarning } from "@/components/pieces/useLeaveWarning";
import {
  clearedFields,
  describeFieldError,
  isChanged,
  keepTyped,
  type ClearedField,
} from "@/app/lib/products/values";
import type { Product, ProductLimits, ProductSaved } from "@/types/products";
import { ProductDialog, secondaryButton } from "./ProductDialog";
import { ProductText } from "./ProductText";
import { describeRetry, useProductSave } from "./useProductSave";

const DISCARD = "¿Cerrar sin guardar? Se pierde lo que escribiste.";
const CLEARED: Record<ClearedField, string> = { name: "el nombre", barcode: "el código de barras" };

/**
 * A new product, or the name and barcode of one. What it holds lives only
 * here, never in the browser's storage: on a shared device the next person
 * must not find it.
 */
export function ProductForm({
  product: opened,
  userId,
  limits,
  isHidden,
  onSaved,
  onLocked,
  onClose,
  onShow,
}: {
  /** Null for a new one. */
  product: Product | null;
  userId: string;
  limits: ProductLimits;
  isHidden: boolean;
  onSaved: (saved: ProductSaved) => void;
  onLocked: (message: string) => void;
  /** `isOutdated`: the catalog may no longer be what it shows. */
  onClose: (isOutdated: boolean) => void;
  /** Closes this and looks for another product in the catalog, by its code. */
  onShow: (sku: string) => void;
}) {
  // The product the changes are made to: the one opened or, after somebody
  // else's change, the one it is now.
  const [product, setProduct] = useState(opened);
  const [wasStale, setWasStale] = useState(false);
  const [sku, setSku] = useState("");
  const [typed, setTyped] = useState({ name: opened?.name ?? "", barcode: opened?.barcode ?? "" });
  const [active, setActive] = useState(true);
  const [clearing, setClearing] = useState<ClearedField[]>([]);
  const { save, isSaving, problem, clearProblem } = useProductSave(userId, onLocked);
  const form = useRef<HTMLFormElement>(null);
  const clearQuestion = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);

  const isDirty = product ? isChanged(product, typed) : sku !== "" || typed.name !== "" || typed.barcode !== "";
  useLeaveWarning(isDirty && !isHidden, DISCARD);

  const errors = problem?.kind === "fields" ? problem.errors : [];
  const errorOf = (field: string) => errors.find((error) => error.field === field);

  // To the first field to correct, to the question, or to the message: on a
  // phone it is above what the screen shows.
  useEffect(() => {
    if (problem?.kind === "fields") form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else messages.current?.scrollIntoView({ block: "nearest" });
  }, [problem, product]);
  useEffect(() => {
    if (clearing.length > 0) clearQuestion.current?.focus();
  }, [clearing]);

  const change = (values: Partial<typeof typed>) => {
    setTyped({ ...typed, ...values });
    setClearing([]);
  };

  const close = () => {
    // Whether it was saved is not known yet.
    if (isSaving) return;
    if (!isDirty || confirm(DISCARD)) onClose(wasStale || problem !== null);
  };

  const send = async () => {
    setClearing([]);
    const values = { name: typed.name, barcode: typed.barcode === "" ? null : typed.barcode };
    const saved = product
      ? await save("PATCH", `/api/products/${product.id}`, { ...values, version: product.version, active: product.active })
      : await save("POST", "/api/products", { ...values, sku, active });
    if (saved) onSaved(saved);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isSaving) return;
    const cleared = product ? clearedFields(product, typed) : [];
    if (cleared.length > 0) setClearing(cleared);
    else send();
  };

  // The current values under the form, what this person wrote still in it.
  if (problem?.kind === "stale" && product) {
    setTyped(keepTyped(product, typed, problem.current));
    setProduct(problem.current);
    setWasStale(true);
    clearProblem();
  }

  const field = (name: string) => {
    const error = errorOf(name);
    return {
      "aria-invalid": error ? true : undefined,
      error: error && describeFieldError(error, limits),
      onShow: error?.code === "taken" && error.sku ? () => onShow(error.sku!) : undefined,
      readOnly: isSaving,
    };
  };

  return (
    <ProductDialog title={opened ? "Editar producto" : "Agregar producto"} isHidden={isHidden} onClose={close}>
      <form ref={form} onSubmit={handleSubmit} noValidate className="space-y-5">
        {(wasStale || problem) && (
          <div ref={messages} className="scroll-m-6 space-y-5">
            {wasStale && product && (
              <div role="alert" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-100">
                <p className="font-medium">Alguien cambió este producto después de que lo abriste. No se guardó nada.</p>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <dt>Nombre ahora:</dt>
                  <dd><ProductText text={product.name} empty="Sin nombre" /></dd>
                  <dt>Código de barras ahora:</dt>
                  <dd><ProductText text={product.barcode} empty="Sin código de barras" /></dd>
                  <dt>Estado ahora:</dt>
                  <dd>{product.active ? "Activo" : "Inactivo"}</dd>
                </dl>
                {isDirty ? (
                  <>
                    <p className="text-sm">Abajo sigue lo que escribiste. Si guardas, reemplaza estos datos.</p>
                    <button
                      type="button"
                      onClick={() => change({ name: product.name, barcode: product.barcode ?? "" })}
                      className={secondaryButton}
                    >
                      Usar los datos de ahora
                    </button>
                  </>
                ) : (
                  <p className="text-sm">El formulario ya tiene los datos de ahora.</p>
                )}
              </div>
            )}
            {problem && problem.kind !== "stale" && (
              <ErrorMessage>{problem.kind === "retry" ? describeRetry(problem.message) : problem.message}</ErrorMessage>
            )}
          </div>
        )}

        {product ? (
          <div>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-200">Código</p>
            <p className="mt-1 text-xl font-semibold"><ProductText text={product.sku} /></p>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              No se puede cambiar: está en las etiquetas impresas y en el historial.
            </p>
          </div>
        ) : (
          <TextField
            label="Código"
            value={sku}
            onChange={setSku}
            hint="No se podrá cambiar después. Se guarda tal como lo escribes, con sus ceros a la izquierda."
            required
            {...field("sku")}
          />
        )}
        <TextField label="Nombre" value={typed.name} onChange={(name) => change({ name })} hint="Opcional." isProse {...field("name")} />
        <TextField
          label="Código de barras"
          value={typed.barcode}
          onChange={(barcode) => change({ barcode })}
          hint="Opcional. También sirve para buscar el producto."
          {...field("barcode")}
        />
        {!product && (
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => !isSaving && setActive(event.target.checked)}
              className="mt-1 h-5 w-5 flex-none"
            />
            <span>
              Activo
              <span className="block text-sm text-gray-500 dark:text-gray-400">
                Se puede elegir al imprimir etiquetas.
              </span>
            </span>
          </label>
        )}

        {clearing.length > 0 && product ? (
          <div
            ref={clearQuestion}
            tabIndex={-1}
            role="group"
            aria-labelledby="clear-question"
            className="space-y-3 rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/30"
          >
            <p id="clear-question" className="font-medium">
              ¿Borrar {clearing.map((name) => CLEARED[name]).join(" y ")} de <ProductText text={product.sku} />?
            </p>
            <ul className="list-inside list-disc text-sm">
              {clearing.map((name) => (
                <li key={name}>
                  Se borra: <ProductText text={product[name]} />
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={send} className="btn btn-md bg-red-700 text-white hover:bg-red-800">
                Sí, borrar y guardar
              </button>
              <button type="button" onClick={() => setClearing([])} className={secondaryButton}>
                No borrar
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={close} aria-disabled={isSaving} className={secondaryButton}>
              Cancelar
            </button>
            <button type="submit" aria-disabled={isSaving} className="btn btn-primary btn-md">
              {isSaving ? "Guardando…" : problem?.kind === "retry" ? "Reintentar" : wasStale && isDirty ? "Guardar lo mío" : "Guardar"}
            </button>
          </div>
        )}
      </form>
    </ProductDialog>
  );
}

function TextField({
  label,
  value,
  onChange,
  hint,
  error,
  onShow,
  isProse = false,
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint: string;
  error?: string;
  onShow?: () => void;
  /** Words, not a code: the keyboard may help. */
  isProse?: boolean;
} & Pick<React.InputHTMLAttributes<HTMLInputElement>, "required" | "readOnly" | "aria-invalid">) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-200">
        {label}
      </label>
      {/* No maxLength: a browser would cut a pasted code without saying so. */}
      <input
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        autoCapitalize={isProse ? "sentences" : "off"}
        autoCorrect={isProse ? undefined : "off"}
        spellCheck={isProse}
        aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
        className="input-base"
        {...input}
      />
      {error && (
        <p id={`${id}-error`} className="text-sm font-medium text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      {onShow && (
        <button type="button" onClick={onShow} className="text-sm font-medium text-blue-600 underline dark:text-blue-400">
          Cerrar y ver ese producto
        </button>
      )}
      <p id={`${id}-hint`} className="text-sm text-gray-500 dark:text-gray-400">
        {hint}
      </p>
    </div>
  );
}

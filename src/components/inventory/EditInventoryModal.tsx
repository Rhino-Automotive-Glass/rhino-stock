"use client";

import { useState, useCallback, useLayoutEffect, useRef } from "react";
import type { InventoryItem } from "@/types/inventory";
import { normalizeRack } from "@/app/lib/pieces/labels";
import type { Area } from "@/app/lib/racks/areas";
import { EtiquetadoSearch } from "./EtiquetadoSearch";

/** The value of "Otro lugar…": no rack name can be empty. */
const OTHER_PLACE = "";

interface EditInventoryModalProps {
  item: InventoryItem;
  /** The racks of the list, offered as the location. */
  areas: Area[];
  isCreator: boolean;
  onClose: () => void;
  onSave: (data: Partial<InventoryItem>) => Promise<void>;
}

export function EditInventoryModal({
  item,
  areas,
  isCreator,
  onClose,
  onSave,
}: EditInventoryModalProps) {
  // Creator edits their own count (unidades), editor edits unidades_2
  const countField = isCreator ? "unidades" : "unidades_2";
  const [formData, setFormData] = useState({
    etiquetado: item.etiquetado,
    countValue: item[countField] ?? 0,
  });
  // A rack of the list, or any other place typed by hand. "b35" counted before
  // the list existed is rack B35, and stays "b35" unless the place is changed.
  const listed = normalizeRack(item.ubicacion);
  const initialPlace = areas.some(({ racks }) => racks.some(({ name }) => name === listed)) ? listed! : OTHER_PLACE;
  const [place, setPlace] = useState(initialPlace);
  const [otherPlace, setOtherPlace] = useState(initialPlace === OTHER_PLACE ? item.ubicacion : "");
  const ubicacion = place === OTHER_PLACE ? otherPlace.trim() : place;
  const isSamePlace = place === initialPlace && (place !== OTHER_PLACE || otherPlace === item.ubicacion);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : type === "number" ? parseInt(value) || 0 : value,
    }));
  };

  const handleEtiquetadoChange = useCallback(
    (code: string) => {
      setFormData((prev) => ({
        ...prev,
        etiquetado: code,
      }));
    },
    []
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);

    try {
      // Send only what changed: the server records who wrote each field
      const saveData: Partial<InventoryItem> = {};

      if (formData.etiquetado !== item.etiquetado) saveData.etiquetado = formData.etiquetado;
      if (!isSamePlace && ubicacion !== item.ubicacion) saveData.ubicacion = ubicacion;
      if (formData.countValue !== item[countField]) saveData[countField] = formData.countValue;

      await onSave(saveData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar");
    } finally {
      setIsSaving(false);
    }
  };

  const isFormValid =
    formData.etiquetado.trim() !== "" &&
    ubicacion !== "" &&
    formData.countValue > 0;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="edit-inventory-title"
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-gray-200 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-gray-950/60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => {
        if (event.target !== dialog.current) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      }}
    >
      <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-700 px-4 py-3 sm:px-6">
        <h3 id="edit-inventory-title" className="text-lg font-semibold text-gray-900 dark:text-white">
          Editar Registro
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="btn size-11 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
        >
          <svg
            className="w-6 h-6"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
        {error && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800">
            <span className="text-sm text-red-700 dark:text-red-300">
              {error}
            </span>
          </div>
        )}

        <div className="space-y-2">
          <label
            htmlFor="edit-etiquetado"
            className="block text-sm font-medium text-gray-700 dark:text-gray-200"
          >
            Producto
          </label>
          <EtiquetadoSearch
            value={formData.etiquetado}
            onChange={handleEtiquetadoChange}
            placeholder="Ej: FW04491"
            id="edit-etiquetado"
            name="edit-etiquetado"
          />
        </div>

        <div className="space-y-2">
          <label
            htmlFor="edit-ubicacion"
            className="block text-sm font-medium text-gray-700 dark:text-gray-200"
          >
            Ubicación
          </label>
          <select
            id="edit-ubicacion"
            value={place}
            onChange={(event) => setPlace(event.target.value)}
            className="input-base"
          >
            {areas
              .filter(({ racks }) => racks.length > 0)
              .map((area) => (
                <optgroup key={area.id} label={`Área ${area.name}`}>
                  {area.racks.map(({ id, name }) => (
                    <option key={id} value={name}>
                      {name}
                    </option>
                  ))}
                </optgroup>
              ))}
            <option value={OTHER_PLACE}>Otro lugar…</option>
          </select>
          {place === OTHER_PLACE && (
            <div className="space-y-1">
              <label htmlFor="edit-otro-lugar" className="block text-sm text-gray-600 dark:text-gray-300">
                Otro lugar
              </label>
              <input
                type="text"
                id="edit-otro-lugar"
                value={otherPlace}
                maxLength={100}
                onChange={(event) => setOtherPlace(event.target.value)}
                placeholder="Ej: piso 2"
                className="input-base"
              />
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label
            htmlFor="edit-countValue"
            className="block text-sm font-medium text-gray-700 dark:text-gray-200"
          >
            {isCreator ? "Unidades (tu conteo)" : "Unidades (tu conteo)"}
          </label>
          <input
            type="number"
            id="edit-countValue"
            name="countValue"
            value={formData.countValue}
            onChange={handleChange}
            min="0"
            className="input-base"
          />
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {isCreator
              ? "Este es tu conteo original"
              : "Ingresa tu conteo independiente"}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 pt-4 dark:border-gray-700">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-secondary btn-md"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!isFormValid || isSaving}
            className="btn btn-primary btn-md"
          >
            {isSaving ? (
              <div className="flex items-center gap-2">
                <svg
                  className="animate-spin h-4 w-4 text-white"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                <span>Guardando...</span>
              </div>
            ) : (
              "Guardar Cambios"
            )}
          </button>
        </div>
      </form>
    </dialog>
  );
}

"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { sendJson } from "@/app/lib/pieces/client";
import { parseRacks } from "@/app/lib/pieces/labels";
import type { Area, Rack } from "@/app/lib/racks/areas";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";

type Usage = { pieces: number; rows: number };

const secondaryButton = "btn px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white";
const deleteButton = "btn px-4 py-2 border border-gray-200 dark:border-gray-700 text-red-600 dark:text-red-400";

const describeUsage = ({ pieces, rows }: Usage) =>
  [
    pieces > 0 && `${pieces} ${pieces === 1 ? "pieza" : "piezas"} con QR`,
    rows > 0 && `${rows} ${rows === 1 ? "registro" : "registros"} en conteo manual`,
  ].filter(Boolean).join(" · ") || "Vacío";

/** Saves one change and reads the page again. `save` says if it worked; if not, `error` says why. */
function useSave() {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (method: "POST" | "PATCH" | "DELETE", url: string, body?: object) => {
    setIsSaving(true);
    setError(null);
    const saved = await sendJson(method, url, body);
    setIsSaving(false);
    if (!saved.ok) setError(saved.message);
    else router.refresh();
    return saved.ok;
  };

  return { save, isSaving, error, setError };
}

export function RackManager({ areas, usage }: { areas: Area[]; usage: Record<string, Usage> }) {
  // One at a time: "area-3" or "rack-12".
  const [editing, setEditing] = useState<string | null>(null);
  const stopEditing = () => setEditing(null);

  return (
    <div className="space-y-6">
      <div className="card p-6 max-w-xl">
        <AddForm
          label="Área nueva"
          placeholder="Ej: Bodega 1"
          button="Agregar área"
          prepare={(name) => ({ url: "/api/areas", body: { name } })}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        {areas.map((area) => (
          <section key={area.id} aria-label={`Área ${area.name}`} className="card p-6 space-y-4">
            {editing === `area-${area.id}` ? (
              <AreaForm area={area} onDone={stopEditing} />
            ) : (
              <div className="flex items-center justify-between gap-4">
                <h3 className="min-w-0 break-words text-lg font-semibold text-gray-900 dark:text-white">
                  Área {area.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditing(`area-${area.id}`)}
                  aria-label={`Cambiar nombre del área ${area.name}`}
                  className={`${secondaryButton} flex-none text-sm`}
                >
                  Cambiar nombre
                </button>
              </div>
            )}

            {area.racks.length === 0 ? (
              <p className="text-gray-600 dark:text-gray-400">Todavía no tiene racks.</p>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                {area.racks.map((rack) => {
                  const used = usage[rack.name] ?? { pieces: 0, rows: 0 };
                  return (
                    <li key={rack.id} className="py-3">
                      {editing === `rack-${rack.id}` ? (
                        <RackForm rack={rack} areaId={area.id} areas={areas} used={used} onDone={stopEditing} />
                      ) : (
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <span className="block break-words font-medium text-gray-900 dark:text-white">
                              {rack.name}
                            </span>
                            <span className="block text-sm text-gray-500 dark:text-gray-400">
                              {describeUsage(used)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setEditing(`rack-${rack.id}`)}
                            aria-label={`Editar rack ${rack.name}`}
                            className={`${secondaryButton} flex-none text-sm`}
                          >
                            Editar
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <AddForm
              label="Agregar racks"
              placeholder="Ej: A15, A16, A17"
              hint="Para agregar varios, sepáralos con comas"
              button="Agregar"
              prepare={(text) => {
                const names = parseRacks(text);
                return names && { url: "/api/racks", body: { area_id: area.id, names } };
              }}
            />
          </section>
        ))}
      </div>
    </div>
  );
}

function AddForm({
  label,
  placeholder,
  hint,
  button,
  prepare,
}: {
  label: string;
  placeholder: string;
  hint?: string;
  button: string;
  /** What to send for this text, or null when a name is too long. */
  prepare: (text: string) => { url: string; body: object } | null;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const { save, isSaving, error, setError } = useSave();

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const request = prepare(text);
    if (request === null) return setError("Cada nombre puede tener hasta 40 caracteres");
    if (await save("POST", request.url, request.body)) setText("");
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-200">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          autoComplete="off"
          autoCapitalize="characters"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          aria-describedby={hint && `${id}-hint`}
          className="input-base min-w-0"
        />
        <button
          type="submit"
          disabled={isSaving || text.replace(/[\s,;]/g, "") === ""}
          className="btn btn-primary btn-md flex-none"
        >
          {button}
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-gray-500 dark:text-gray-400">
          {hint}
        </p>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </form>
  );
}

function AreaForm({ area, onDone }: { area: Area; onDone: () => void }) {
  const [name, setName] = useState(area.name);
  const { save, isSaving, error } = useSave();

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (await save("PATCH", `/api/areas/${area.id}`, { name })) onDone();
      }}
      className="space-y-3"
    >
      <NameField label="Nombre del área" value={name} onChange={setName} />
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <FormButtons
        isSaving={isSaving}
        isEmpty={name.trim() === ""}
        onCancel={onDone}
        deleteLabel={area.racks.length === 0 ? "Eliminar área" : undefined}
        onDelete={async () => {
          if (!confirm(`¿Eliminar el área ${area.name}?`)) return;
          if (await save("DELETE", `/api/areas/${area.id}`)) onDone();
        }}
      />
    </form>
  );
}

function RackForm({
  rack,
  areaId,
  areas,
  used,
  onDone,
}: {
  rack: Rack;
  areaId: number;
  areas: Area[];
  used: Usage;
  onDone: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(rack.name);
  const [newAreaId, setNewAreaId] = useState(areaId);
  const { save, isSaving, error } = useSave();
  const isEmpty = used.pieces === 0 && used.rows === 0;

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (await save("PATCH", `/api/racks/${rack.id}`, { name, area_id: newAreaId })) onDone();
      }}
      className="space-y-3"
    >
      <NameField label="Nombre del rack" value={name} onChange={setName} />
      <div className="space-y-2">
        <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-200">
          Área
        </label>
        <select
          id={id}
          value={newAreaId}
          onChange={(event) => setNewAreaId(Number(event.target.value))}
          className="input-base"
        >
          {areas.map((area) => (
            <option key={area.id} value={area.id}>
              {area.name}
            </option>
          ))}
        </select>
      </div>
      {!isEmpty && (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Lo que hay en este rack toma el nombre nuevo. Para eliminarlo, primero tiene que estar vacío.
        </p>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <FormButtons
        isSaving={isSaving}
        isEmpty={name.trim() === ""}
        onCancel={onDone}
        deleteLabel={isEmpty ? "Eliminar rack" : undefined}
        onDelete={async () => {
          if (!confirm(`¿Eliminar el rack ${rack.name}?`)) return;
          if (await save("DELETE", `/api/racks/${rack.id}`)) onDone();
        }}
      />
    </form>
  );
}

function NameField({ label, value, onChange }: { label: string; value: string; onChange: (name: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-200">
        {label}
      </label>
      <input
        id={id}
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        maxLength={40}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="input-base"
      />
    </div>
  );
}

function FormButtons({
  isSaving,
  isEmpty,
  onCancel,
  deleteLabel,
  onDelete,
}: {
  isSaving: boolean;
  isEmpty: boolean;
  onCancel: () => void;
  /** Left out when it cannot be deleted. */
  deleteLabel?: string;
  onDelete: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={isSaving || isEmpty} className="btn btn-primary px-4 py-2">
        Guardar
      </button>
      <button type="button" onClick={onCancel} disabled={isSaving} className={secondaryButton}>
        Cancelar
      </button>
      {deleteLabel && (
        <button type="button" onClick={onDelete} disabled={isSaving} className={`${deleteButton} ml-auto`}>
          {deleteLabel}
        </button>
      )}
    </div>
  );
}

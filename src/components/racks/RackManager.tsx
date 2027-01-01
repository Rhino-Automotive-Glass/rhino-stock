"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { sendJson } from "@/app/lib/pieces/client";
import { parseRacks } from "@/app/lib/pieces/labels";
import type { Area, Rack } from "@/app/lib/racks/areas";
import {
  countPieces,
  describeRack,
  describeSearch,
  matchesProduct,
  searchStock,
  type RackStock,
  type StockByRack,
} from "@/app/lib/racks/stock";
import { matchesStockSearch } from "@/app/lib/inventory/search";
import { StockSearch } from "@/components/inventory/StockSearch";
import { Inventory } from "@/components/access/InventoryGuard";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { RackDialog, type RackMoving } from "./RackDialog";
import { RackDrawing } from "./RackDrawing";
import { PencilIcon, RackIcon, SearchIcon, WarehouseIcon } from "./icons";

const secondaryButton = "btn px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white";
const deleteButton = "btn px-4 py-2 border border-gray-200 dark:border-gray-700 text-red-600 dark:text-red-400";
const iconButton =
  "btn min-h-11 min-w-11 flex-none p-2 text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-white dark:hover:bg-gray-700";

/** Products listed under a rack; the drawing shows all of them. */
const MOST_PRODUCTS = 4;

const EMPTY: RackStock = { withQr: 0, counted: 0, rows: 0, products: [] };
const totalOf = ({ withQr, counted }: RackStock) => withQr + counted;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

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

/**
 * The warehouse map: areas, their racks and what each holds. Who manages racks
 * changes them here; with `onChoose`, a rack opens with the button that starts
 * adding pieces to it; with `moving`, its pieces can be picked up, and the hand
 * put down in it.
 */
export function RackManager({
  areas: allAreas,
  stock,
  elsewhere,
  canManage,
  onChoose,
  moving,
}: {
  areas: Area[];
  /**
   * Null for who may not see the inventory: the map has the areas and racks,
   * and never says or suggests what is in them, nor that they are empty.
   */
  stock: StockByRack | null;
  elsewhere: { place: string; units: number }[];
  /** Rename, add and delete areas and racks; also shows the manual count, which it was given. */
  canManage: boolean;
  onChoose?: (rack: string) => void;
  moving?: {
    handCount: number;
    onPickUp: (rack: Rack, pieceIds: number[]) => Promise<boolean>;
    onPutDown: (rack: string) => Promise<boolean>;
  };
}) {
  // One at a time: "area-3" or "rack-12".
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [lookingIn, setLookingIn] = useState<Rack | null>(null);
  const stopEditing = () => setEditing(null);
  // An area with no racks is only there to add some.
  const areas = canManage ? allAreas : allAreas.filter(({ racks }) => racks.length > 0);
  // Location search works even for staff who can scan but cannot see stock contents.
  const visibleAreas = locationQuery.trim() ? areas.map((area) => ({
    ...area,
    racks: area.racks.filter((rack) => matchesStockSearch(locationQuery, rack.name, area.name)),
  })).filter((area) => area.racks.length > 0 || matchesStockSearch(locationQuery, area.name)) : areas;
  const stockOf = (rack: Rack) => stock?.[rack.name] ?? EMPTY;

  const rackCount = areas.reduce((sum, area) => sum + area.racks.length, 0);
  const pieceCount = Object.values(stock ?? {}).reduce((sum, rack) => sum + totalOf(rack), 0);
  const elsewhereCount = elsewhere.reduce((sum, { units }) => sum + units, 0);
  const found = stock && searchStock(stock, query);
  const rackTotal = `${plural(rackCount, "rack", "racks")} ${stock ? "de" : "en"} ${plural(areas.length, "área", "áreas")}`;

  if (!canManage && areas.length === 0) {
    return (
      <p role="status" className="text-gray-700 dark:text-gray-200">
        Todavía no hay racks. Pide a un administrador que los agregue.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2 text-gray-700 dark:text-gray-200">
        <p>
          {stock ? (
            <Inventory as="span">
              {countPieces(pieceCount)} en {rackTotal}.
            </Inventory>
          ) : (
            `${rackTotal}. Tu cuenta no puede ver lo que tienen.`
          )}
          {onChoose && rackCount > 0 && (stock ? " Toca un rack para ver lo que tiene y agregar piezas." : " Toca un rack para agregar piezas.")}
          {moving && rackCount > 0 && (stock
            ? " Toca un rack para levantar piezas de él, o para dejar ahí las que tienes en mano."
            : " Para levantar una pieza, escanéala. Toca un rack para dejar ahí las que tienes en mano.")}
        </p>
        {elsewhereCount > 0 && (
          <Inventory>
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-100">
              {countPieces(elsewhereCount)} del conteo manual {elsewhereCount === 1 ? "está" : "están"} en lugares que no
              son racks de la lista: {elsewhere.map(({ place, units }) => `${place} (${units})`).join(", ")}.
            </p>
          </Inventory>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <StockSearch query={locationQuery} onChange={setLocationQuery} placeholder="Buscar rack o área" />
        {locationQuery.trim() && <p role="status" className="text-sm text-gray-600 dark:text-gray-400">{plural(visibleAreas.reduce((sum, area) => sum + area.racks.length, 0), "rack encontrado", "racks encontrados")}</p>}
      </div>
      {visibleAreas.length === 0 && locationQuery.trim() && (
        <p className="rounded-lg border border-dashed border-gray-300 p-5 text-center text-gray-600 dark:border-gray-600 dark:text-gray-400">No hay racks o áreas con ese nombre. Prueba otra búsqueda.</p>
      )}

      {stock && (
        <div className="sticky top-0 z-10 -mx-4 px-4 py-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 bg-background/90 backdrop-blur border-b border-gray-200 dark:border-gray-700">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-sm">
              <label htmlFor="rack-search" className="sr-only">
                Buscar un producto
              </label>
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
              <input
                id="rack-search"
                type="search"
                autoComplete="off"
                autoCapitalize="characters"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar un producto, ej: FW04491"
                className="input-base"
                style={{ paddingLeft: "2.5rem" }}
              />
            </div>
            <Legend isSearching={found !== null} withCount={canManage} />
          </div>
          {found && (
            <Inventory>
              <p role="status" className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                {describeSearch(found)}
              </p>
            </Inventory>
          )}
        </div>
      )}

      {visibleAreas.map((area) => {
        const fullArea = areas.find(({ id }) => id === area.id)!;
        const areaPieces = fullArea.racks.reduce((sum, rack) => sum + totalOf(stockOf(rack)), 0);
        return (
          <section key={area.id} aria-label={`Área ${area.name}`} className="card p-4 sm:p-6 space-y-5">
            {editing === `area-${area.id}` ? (
              <AreaForm area={fullArea} onDone={stopEditing} />
            ) : (
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 flex-none items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300">
                  <WarehouseIcon className="h-6 w-6" />
                </span>
                <div className="min-w-0 flex-auto">
                  <h3 className="break-words text-lg font-semibold text-gray-900 dark:text-white">Área {area.name}</h3>
                  {area.racks.length > 0 && (
                    <p className="text-sm tabular-nums text-gray-500 dark:text-gray-400">
                      {stock ? (
                        <Inventory as="span">
                          {countPieces(areaPieces)} en {plural(fullArea.racks.length, "rack", "racks")}
                        </Inventory>
                      ) : (
                        plural(fullArea.racks.length, "rack", "racks")
                      )}
                    </p>
                  )}
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setEditing(`area-${area.id}`)}
                    aria-label={`Cambiar nombre del área ${area.name}`}
                    className={`${secondaryButton} flex flex-none items-center gap-2 text-sm`}
                  >
                    <PencilIcon className="h-4 w-4" />
                    <span className="hidden sm:inline">Cambiar nombre</span>
                  </button>
                )}
              </div>
            )}

            {area.racks.length === 0 ? (
              <p className="rounded-lg border-2 border-dashed border-gray-200 dark:border-gray-700 px-4 py-6 text-center text-gray-600 dark:text-gray-400">
                {locationQuery.trim() && fullArea.racks.length > 0 ? "No hay racks que coincidan en esta área." : "Todavía no tiene racks. Agrégalos abajo."}
              </p>
            ) : (
              <ul className="grid gap-2 sm:gap-3 [grid-template-columns:repeat(auto-fill,minmax(8.5rem,1fr))] sm:[grid-template-columns:repeat(auto-fill,minmax(15rem,1fr))]">
                {area.racks.map((rack) => {
                  const inRack = stockOf(rack);
                  const foundHere = found?.racks.find(({ name }) => name === rack.name);
                  return (
                    <li
                      key={rack.id}
                      data-found={foundHere ? true : undefined}
                      className={[
                        "min-w-0 rounded-lg border bg-gray-50 p-2.5 sm:p-3 dark:bg-gray-900/50",
                        foundHere
                          ? "border-amber-400 ring-1 ring-amber-400 dark:border-amber-400/80"
                          : "border-gray-200 dark:border-gray-700",
                        found && !foundHere ? "opacity-60" : "",
                      ].join(" ")}
                    >
                      {editing === `rack-${rack.id}` ? (
                        <RackForm
                          rack={rack}
                          areaId={area.id}
                          areas={areas}
                          isEmpty={stock ? inRack.withQr === 0 && inRack.rows === 0 : null}
                          onDone={stopEditing}
                        />
                      ) : (
                        <RackCard
                          rack={rack}
                          stock={stock && inRack}
                          query={query}
                          onEdit={canManage ? () => setEditing(`rack-${rack.id}`) : undefined}
                          // Without the contents, the window is only for its buttons.
                          onOpen={stock || onChoose || moving ? () => setLookingIn(rack) : undefined}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {canManage && (
              <AddForm
                className="max-w-xl"
                label="Agregar racks"
                placeholder="Ej: A15, A16, A17"
                hint="Para agregar varios, sepáralos con comas"
                button="Agregar"
                prepare={(text) => {
                  const names = parseRacks(text);
                  return names && { url: "/api/racks", body: { area_id: area.id, names } };
                }}
              />
            )}
          </section>
        );
      })}

      {canManage && (
        <div className="rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-600 p-4 sm:p-6 max-w-xl">
          <AddForm
            label="Área nueva"
            placeholder="Ej: Bodega 1"
            button="Agregar área"
            prepare={(name) => ({ url: "/api/areas", body: { name } })}
          />
        </div>
      )}

      {lookingIn && (
        <RackDialog
          rackId={lookingIn.id}
          name={lookingIn.name}
          canView={stock !== null}
          onClose={() => setLookingIn(null)}
          onChoose={
            onChoose &&
            (() => {
              setLookingIn(null);
              onChoose(lookingIn.name);
            })
          }
          moving={
            moving &&
            ({
              handCount: moving.handCount,
              onPickUp: (pieceIds) => moving.onPickUp(lookingIn, pieceIds),
              onPutDown: () => moving.onPutDown(lookingIn.name),
            } satisfies RackMoving)
          }
        />
      )}
    </div>
  );
}

function Legend({ isSearching, withCount }: { isSearching: boolean; withCount: boolean }) {
  const item = "flex items-center gap-2";
  const pane = "h-5 w-1.5 rounded-[2px] -skew-x-[8deg]";
  return (
    <ul aria-label="Cómo leer los racks" className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-600 dark:text-gray-300">
      <li className={item}>
        <span aria-hidden="true" className={`${pane} pane-glass`} /> Con QR
      </li>
      {withCount && (
        <li className={item}>
          <span aria-hidden="true" className={`${pane} pane-counted`} /> Conteo manual
        </li>
      )}
      {isSearching && (
        <li className={item}>
          <span aria-hidden="true" className={`${pane} pane-glass pane-found`} /> Lo que buscas
        </li>
      )}
    </ul>
  );
}

/** "57 piezas", then how many have a QR and how many come from the manual count, marked like in the legend. */
function RackTotals({ stock }: { stock: RackStock }) {
  const all = totalOf(stock);
  if (all === 0) return <span className="block text-sm text-gray-500 dark:text-gray-400">{describeRack(stock)}</span>;

  const part = (count: number, pane: string, label: string) =>
    count > 0 && (
      <span className="flex items-center gap-1">
        <span aria-hidden="true" className={`h-3.5 w-1 rounded-[1px] -skew-x-[8deg] ${pane}`} />
        {count}
        <span className="sr-only"> {label}</span>
      </span>
    );

  return (
    <span className="flex flex-wrap items-center gap-x-3 text-sm tabular-nums text-gray-500 dark:text-gray-400">
      <span className="font-medium text-gray-700 dark:text-gray-200">{countPieces(all)}</span>
      {part(stock.withQr, "pane-glass", "con QR")}
      {part(stock.counted, "pane-counted", "del conteo manual")}
    </span>
  );
}

function RackCard({
  rack,
  stock,
  query,
  onEdit,
  onOpen,
}: {
  rack: Rack;
  /** Null for who may not see the inventory. */
  stock: RackStock | null;
  query: string;
  /** Absent for who cannot change racks. */
  onEdit?: () => void;
  onOpen?: () => void;
}) {
  const products = stock?.products ?? [];
  const shown = products.slice(0, MOST_PRODUCTS);
  const more = products.length - shown.length;
  const isSearching = query.trim() !== "";

  // The whole card opens the rack: its labels, and adding pieces to it.
  return (
    <div className="relative space-y-3">
      <div className="flex items-start gap-2">
        <RackIcon className="mt-0.5 h-5 w-5 flex-none text-gray-400 dark:text-gray-500" />
        <div className="min-w-0 flex-auto">
          <span className="block break-words font-semibold text-gray-900 dark:text-white">{rack.name}</span>
          {stock && (
            <Inventory>
              <RackTotals stock={stock} />
            </Inventory>
          )}
        </div>
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Editar rack ${rack.name}`}
            title="Editar"
            className={`${iconButton} relative z-10`}
          >
            <PencilIcon className="h-5 w-5" />
          </button>
        )}
      </div>

      {stock && (
        <Inventory>
          <RackDrawing name={rack.name} stock={stock} query={query} />
        </Inventory>
      )}

      {shown.length > 0 && (
        <Inventory>
          <dl className="space-y-1 text-sm">
            {shown.map(({ etiquetado, withQr, counted, disagree }) => (
              <div
                key={etiquetado}
                className={[
                  "flex items-baseline justify-between gap-3",
                  isSearching && matchesProduct(etiquetado, query)
                    ? "font-semibold text-amber-700 dark:text-amber-300"
                    : "text-gray-700 dark:text-gray-300",
                ].join(" ")}
              >
                <dt className="min-w-0 truncate">{etiquetado}</dt>
                <dd className="flex-none tabular-nums">
                  {withQr + counted}
                  {disagree && (
                    <span title="Los dos conteos no coinciden" className="ml-1 text-amber-600 dark:text-amber-400">
                      *<span className="sr-only"> (los dos conteos no coinciden)</span>
                    </span>
                  )}
                </dd>
              </div>
            ))}
            {more > 0 && (
              <p className="text-gray-500 dark:text-gray-400">
                y {plural(more, "producto más", "productos más")}
              </p>
            )}
          </dl>
        </Inventory>
      )}

      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          aria-label={stock ? `Ver lo que hay en ${rack.name}` : `Elegir ${rack.name}`}
          className="absolute -inset-2.5 sm:-inset-3 rounded-lg hover:bg-sky-500/5 hover:ring-2 hover:ring-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        />
      )}
    </div>
  );
}

function AddForm({
  className = "",
  label,
  placeholder,
  hint,
  button,
  prepare,
}: {
  className?: string;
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
    <form onSubmit={handleSubmit} className={`space-y-2 ${className}`}>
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
  isEmpty,
  onDone,
}: {
  rack: Rack;
  areaId: number;
  areas: Area[];
  /** Null when this person may not know. */
  isEmpty: boolean | null;
  onDone: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(rack.name);
  const [newAreaId, setNewAreaId] = useState(areaId);
  const { save, isSaving, error } = useSave();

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
          {isEmpty === null
            ? "Lo que haya en este rack toma el nombre nuevo. Para eliminarlo hay que ver que está vacío, y tu cuenta no puede ver el inventario."
            : "Lo que hay en este rack toma el nombre nuevo. Para eliminarlo, primero tiene que estar vacío."}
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

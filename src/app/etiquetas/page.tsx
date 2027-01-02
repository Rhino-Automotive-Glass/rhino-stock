import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Inventory, InventoryGuard } from "@/components/access/InventoryGuard";
import { NoAccess } from "@/components/access/NoAccess";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { PrintLabelsButton } from "@/components/pieces/LabelForm";
import { LabelLists, type LabelList } from "@/components/pieces/LabelLists";
import { SearchIcon } from "@/components/racks/icons";
import { createClient } from "@/app/lib/supabase/server";
import { inventoryAccess } from "@/app/lib/auth/inventory-access";
import { getCurrentUser } from "@/app/lib/auth/user";
import { parseLabelSearch, pieceOrCodePrefix } from "@/app/lib/pieces/label-lists";
import { parseTypedPiece } from "@/app/lib/pieces/labels";
import type { ListedLabel } from "@/components/pieces/LabelDialog";
import type { StockPiece } from "@/types/pieces";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Etiquetas QR") };

/** Labels loaded per list; search reaches the others. */
const LOAD_LIMIT = 500;

// ilike wildcards typed by the person are searched as they are.
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const typed = typeof q === "string" ? q : "";
  const search = parseLabelSearch(typed);
  const supabase = await createClient();
  const user = await getCurrentUser(supabase);
  const { permissions, userId, isChecked } = user;
  const access = inventoryAccess(user);

  if (!userId || !permissions.canPrint) {
    return (
      <PageShell permissions={permissions}>
        <NoAccess title="Etiquetas QR" isChecked={isChecked}>
          Tu cuenta no puede imprimir etiquetas.
        </NoAccess>
      </PageShell>
    );
  }

  // Printing does not give the lists: they say which labels are on a piece, and
  // where it is. One label is opened by its number, without its details.
  if (!permissions.canView) {
    const pieceId = parseTypedPiece(typed);
    if (pieceId !== null) redirect(`/p/${pieceId}`);
    return (
      <PageShell permissions={permissions}>
        <InventoryGuard access={access}>
          <PageTitle title="Etiquetas QR">Imprime una etiqueta para cada pieza que pasó la revisión</PageTitle>
          <div className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="numero-etiqueta" className="block text-sm font-medium text-gray-700 dark:text-gray-200">
                Reimprimir, corregir o cancelar una etiqueta
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Form action="/etiquetas" className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-auto sm:max-w-md">
                  <input
                    id="numero-etiqueta"
                    name="q"
                    inputMode="numeric"
                    autoComplete="off"
                    defaultValue={typed}
                    placeholder="Su número, ej. 123"
                    className="input-base min-w-0 flex-auto sm:max-w-xs"
                  />
                  <button type="submit" className="btn btn-md btn-secondary">
                    Abrir
                  </button>
                </Form>
                <PrintLabelsButton key={userId} userId={userId} />
              </div>
              {typed !== "" && <ErrorMessage>Escribe solo el número de la etiqueta.</ErrorMessage>}
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Tu cuenta no puede ver el inventario, así que aquí no aparecen las etiquetas impresas ni en qué piezas
              están. Si lo necesitas, pide el permiso a un administrador.
            </p>
          </div>
        </InventoryGuard>
      </PageShell>
    );
  }

  const load = async (statuses: StockPiece["status"][]): Promise<LabelList | null> => {
    let query = supabase
      .from("stock_pieces")
      .select("id, etiquetado, product_code_id, status, ubicacion, holder, created_at", { count: "exact" })
      .in("status", statuses)
      .order("id", { ascending: false })
      .limit(LOAD_LIMIT);
    if (search && "code" in search) query = query.ilike("etiquetado", `%${escapeLike(search.code)}%`);
    else if (search && "codePrefix" in search) query = query.or(pieceOrCodePrefix(search));
    else if (search) query = query.eq("id", search.number);

    const { data, count, error } = await query;
    if (error) {
      console.error("Error fetching labels:", error);
      return null;
    }
    return { labels: data as ListedLabel[], total: count ?? data.length };
  };
  // A piece in a hand is between two racks: its label is still assigned.
  const [free, used] = await Promise.all([load(["printed"]), load(["in_rack", "in_hand"])]);

  return (
    <PageShell permissions={permissions}>
      <PageTitle title="Etiquetas QR">Imprime una etiqueta para cada pieza que pasó la revisión</PageTitle>
      <div className="space-y-6">
        <InventoryGuard access={access} hides="parts">
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <Inventory className="min-w-0 flex-1 basis-full sm:basis-auto sm:max-w-lg">
                <Form action="/etiquetas" className="flex items-center gap-2">
                  <label htmlFor="buscar-etiqueta" className="sr-only">
                    Buscar etiqueta
                  </label>
                  <div className="relative min-w-0 flex-auto sm:max-w-md">
                    <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
                    <input
                      id="buscar-etiqueta"
                      name="q"
                      type="search"
                      defaultValue={typed}
                      placeholder="Buscar por producto o etiqueta"
                      className="input-base"
                      style={{ paddingLeft: "2.5rem" }}
                    />
                  </div>
                  <button type="submit" className="btn btn-md btn-secondary">
                    Buscar
                  </button>
                </Form>
              </Inventory>
              <PrintLabelsButton key={userId} userId={userId} />
              {search && (
                <Inventory>
                  <Link href="/etiquetas" className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400">
                    Quitar búsqueda
                  </Link>
                </Inventory>
              )}
            </div>

            <Inventory>
              {free && used ? (
                <LabelLists key={`${userId}:${typed}`} userId={userId} free={free} used={used} isSearching={search !== null} loadLimit={LOAD_LIMIT} />
              ) : (
                <ErrorMessage>No se pudieron cargar las etiquetas. Recarga la página.</ErrorMessage>
              )}
            </Inventory>
          </div>
        </InventoryGuard>
      </div>
    </PageShell>
  );
}

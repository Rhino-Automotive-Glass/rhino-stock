import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { LabelForm } from "@/components/pieces/LabelForm";
import { LabelLists, type LabelList } from "@/components/pieces/LabelLists";
import { SearchIcon } from "@/components/racks/icons";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { parseLabelSearch, pieceOrCodePrefix } from "@/app/lib/pieces/label-lists";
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
  const { permissions, userId } = await getCurrentUser(supabase);

  if (!userId || !permissions.canPrint) {
    return (
      <PageShell permissions={permissions}>
        <PageTitle title="Etiquetas QR">Tu cuenta no puede imprimir etiquetas.</PageTitle>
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
        <div className="card p-5 md:p-6">
          <LabelForm key={userId} userId={userId} />
        </div>

        <Form action="/etiquetas" className="flex flex-wrap items-center gap-2">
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
              placeholder="Número o producto, ej. 123 o RQ0000"
              className="input-base"
              style={{ paddingLeft: "2.5rem" }}
            />
          </div>
          <button type="submit" className="btn btn-md border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white">
            Buscar
          </button>
          {search && (
            <Link href="/etiquetas" className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400">
              Quitar búsqueda
            </Link>
          )}
        </Form>

        {free && used ? (
          <LabelLists key={typed} free={free} used={used} isSearching={search !== null} loadLimit={LOAD_LIMIT} />
        ) : (
          <ErrorMessage>No se pudieron cargar las etiquetas. Recarga la página.</ErrorMessage>
        )}
      </div>
    </PageShell>
  );
}

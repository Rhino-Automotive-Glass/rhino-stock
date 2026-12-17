import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { HandsNow } from "@/components/movements/HandsNow";
import { MovementFilters } from "@/components/movements/MovementFilters";
import { MovementList } from "@/components/movements/MovementList";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { filtersToSearch, parseFilters } from "@/app/lib/movements/movements";
import { areaByRack, loadHands, loadMovements, loadPeople } from "@/app/lib/movements/query";
import { getAreas } from "@/app/lib/racks/areas";

export const metadata: Metadata = { title: "Movimientos - Rhino Stock" };

const PAGE_ROWS = 100;

/**
 * Movimientos: everything that happened to labelled pieces, newest first: what,
 * from where, to where, who and when. For whoever confirms counts.
 */
export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const supabase = await createClient();
  const { permissions } = await getCurrentUser(supabase);

  if (!permissions.canConfirm) {
    return (
      <PageShell permissions={permissions}>
        <PageTitle title="Movimientos">Tu cuenta no puede ver los movimientos.</PageTitle>
      </PageShell>
    );
  }

  const filters = parseFilters(await searchParams);
  const now = new Date();
  const { areas, failed: areasFailed } = await getAreas(supabase);
  const [list, { hands, failed: handsFailed }, people] = await Promise.all([
    loadMovements(supabase, filters, areas, now, PAGE_ROWS),
    loadHands(supabase),
    loadPeople(supabase),
  ]);
  const hasFailed = areasFailed || list.failed || handsFailed;
  const search = filtersToSearch(filters);
  const last = list.rows.at(-1);

  return (
    <PageShell permissions={permissions}>
      <PageTitle title="Movimientos">
        Todo lo que pasó con las piezas con etiqueta: qué, de dónde, a dónde, quién y cuándo.
      </PageTitle>
      <div className="space-y-6">
        <HandsNow hands={hands} now={now} />

        <div className="card space-y-4 p-4 md:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <MovementFilters
              key={search}
              filters={filters}
              areas={areas.map(({ name, racks }) => ({ name, racks: racks.map((rack) => rack.name) }))}
              people={people}
            />
            <a
              href={`/movimientos/csv${filtersToSearch(filters, { antes: null })}`}
              download
              className="btn btn-md border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
            >
              Descargar CSV
            </a>
          </div>

          {hasFailed ? (
            <ErrorMessage>No se pudieron cargar los movimientos. Recarga la página.</ErrorMessage>
          ) : (
            <MovementList rows={list.rows} areaOf={areaByRack(areas)} now={now} />
          )}

          {filters.antes && (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Estás viendo movimientos anteriores.{" "}
              <Link href={`/movimientos${filtersToSearch(filters, { antes: null })}`} className="text-sky-700 underline dark:text-sky-300">
                Volver a los más recientes
              </Link>
            </p>
          )}
          {list.hasMore && last && (
            <div className="text-center">
              <Link
                href={`/movimientos${filtersToSearch(filters, { antes: last.id })}`}
                className="btn btn-md border border-gray-300 text-gray-900 dark:border-gray-600 dark:text-white"
              >
                Ver más antiguos
              </Link>
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}

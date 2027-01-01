import type { Metadata } from "next";
import Link from "next/link";
import { InventoryGuard } from "@/components/access/InventoryGuard";
import { NoAccess } from "@/components/access/NoAccess";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { HandsNow } from "@/components/movements/HandsNow";
import { MovementFilters } from "@/components/movements/MovementFilters";
import { MovementList } from "@/components/movements/MovementList";
import { createClient } from "@/app/lib/supabase/server";
import { inventoryAccess } from "@/app/lib/auth/inventory-access";
import { getCurrentUser } from "@/app/lib/auth/user";
import { filtersToSearch, parseFilters } from "@/app/lib/movements/movements";
import { loadChoices, loadHands, loadMovements } from "@/app/lib/movements/query";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Movimientos") };

const PAGE_ROWS = 100;

/**
 * Movimientos: everything that happened to labelled pieces, newest first: what,
 * from where, to where, who and when. For whoever confirms counts and may see
 * the inventory: the history says where every piece was.
 */
export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const supabase = await createClient();
  const user = await getCurrentUser(supabase);
  const { permissions, isChecked } = user;
  const access = inventoryAccess(user);

  if (!permissions.canConfirm || !permissions.canView) {
    return (
      <PageShell permissions={permissions}>
        <InventoryGuard access={access}>
          <NoAccess title="Movimientos" isChecked={isChecked}>
            {permissions.canConfirm
              ? "Tu cuenta no puede ver el inventario, y los movimientos son parte de él. Si lo necesitas, pide el permiso a un administrador."
              : "Tu cuenta no puede ver los movimientos."}
          </NoAccess>
        </InventoryGuard>
      </PageShell>
    );
  }

  const filters = parseFilters(await searchParams);
  const now = new Date();
  const [list, { hands, failed: handsFailed }, choices] = await Promise.all([
    loadMovements(supabase, filters, now, PAGE_ROWS),
    loadHands(supabase),
    loadChoices(supabase),
  ]);
  const hasFailed = choices.failed || list.failed;
  const search = filtersToSearch(filters);
  const last = list.rows.at(-1);

  return (
    <PageShell permissions={permissions}>
      <InventoryGuard access={access}>
        <PageTitle title="Movimientos">
          Todo lo que pasó con las piezas con etiqueta: qué, de dónde, a dónde, quién y cuándo.
        </PageTitle>
        <div className="space-y-6">
          {handsFailed ? <ErrorMessage>No se pudo comprobar quién tiene piezas en mano. Recarga la página.</ErrorMessage> : <HandsNow hands={hands} now={now} />}

          <div className="card space-y-4 p-4 md:p-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <MovementFilters
                key={search}
                filters={filters}
                areas={choices.areas}
                people={choices.people}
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
              <MovementList rows={list.rows} now={now} />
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
      </InventoryGuard>
    </PageShell>
  );
}

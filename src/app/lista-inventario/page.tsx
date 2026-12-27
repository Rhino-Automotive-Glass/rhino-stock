import { loadManualCounts } from "@/app/lib/inventory/load";
import { InventoryListClient, InventoryTabs } from "@/components/inventory";
import { PageShell } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { PiecesTable } from "@/components/pieces/PiecesTable";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import type { RoleState } from "@/app/lib/auth/role";
import { NO_STOCK_PERMISSIONS, type StockPermissions } from "@/app/lib/auth/permissions";
import { hideOtherCounts } from "@/app/lib/inventory/counts";
import { getPieceCounts, type PieceCount } from "@/app/lib/pieces/counts";
import { getAreas, type Area } from "@/app/lib/racks/areas";
import type { InventoryItem } from "@/types/inventory";

interface InventoryAndUser {
  items: InventoryItem[];
  manualFailed: boolean;
  areas: Area[];
  pieceCounts: PieceCount[];
  pieceCountsFailed: boolean;
  email: string;
  role: RoleState;
  permissions: StockPermissions;
}

async function getInventoryAndUser(): Promise<InventoryAndUser> {
  // Resolve the request cookies outside the data error handler so Next can
  // switch to dynamic rendering before loading this user's blind counts.
  const supabase = await createClient();
  try {
    const [{ email, role, permissions }, { data, error }, { counts, failed }, { areas }] = await Promise.all([
      getCurrentUser(supabase),
      loadManualCounts(supabase),
      getPieceCounts(supabase),
      getAreas(supabase),
    ]);

    if (error) {
      console.error("Error fetching inventory:", error);
    }

    const items = (data || []).map((item: InventoryItem) => hideOtherCounts(item, email, permissions.canConfirm));

    return { items, manualFailed: !!error, areas, pieceCounts: counts, pieceCountsFailed: failed, email, role, permissions };
  } catch (error) {
    console.error("Error fetching inventory:", error);
    return {
      items: [],
      manualFailed: true,
      areas: [],
      pieceCounts: [],
      pieceCountsFailed: true,
      email: "Unknown",
      role: { status: "unavailable" } as RoleState,
      permissions: NO_STOCK_PERMISSIONS,
    };
  }
}

export default async function ListaInventario() {
  const { items: inventory, manualFailed, areas, pieceCounts, pieceCountsFailed, email: currentUserEmail, role, permissions } =
    await getInventoryAndUser();

  return (
    <PageShell permissions={permissions} welcome={{ email: currentUserEmail, role }}>
      <div className="card p-6 md:p-8">
        <h2 className="mb-6 text-2xl font-semibold text-gray-900 dark:text-white">
          Lista de Inventario
        </h2>
        <InventoryTabs
          // Until the first piece is scanned there is nothing to see in the other tab.
          initial={pieceCounts.length > 0 ? "pieces" : "manual"}
          pieces={
            pieceCountsFailed ? (
              <ErrorMessage>No se pudieron cargar las piezas con QR.</ErrorMessage>
            ) : (
              <PiecesTable counts={pieceCounts} />
            )
          }
          manual={manualFailed ? (
            <ErrorMessage>No se pudo cargar el conteo manual. Recarga la página.</ErrorMessage>
          ) : (
            <>
              <div className="mb-6">
                <p className="text-gray-600 dark:text-gray-400">
                  {inventory.length} {inventory.length === 1 ? "registro" : "registros"} en total
                </p>
              </div>
              <InventoryListClient initialItems={inventory} areas={areas} currentUserEmail={currentUserEmail} permissions={permissions} />
            </>
          )}
        />
      </div>
    </PageShell>
  );
}

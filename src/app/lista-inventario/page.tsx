import Link from "next/link";
import { InventoryListClient, InventoryTabs } from "@/components/inventory";
import { PageShell } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { PiecesTable } from "@/components/pieces/PiecesTable";
import { ScanLink } from "@/components/pieces/ScanLink";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { NO_STOCK_PERMISSIONS, type StockPermissions } from "@/app/lib/auth/permissions";
import { hideOtherCounts } from "@/app/lib/inventory/counts";
import { getPieceCounts, type PieceCount } from "@/app/lib/pieces/counts";
import type { InventoryItem } from "@/types/inventory";

interface InventoryAndUser {
  items: InventoryItem[];
  pieceCounts: PieceCount[];
  pieceCountsFailed: boolean;
  email: string;
  roleName: string;
  permissions: StockPermissions;
}

async function getInventoryAndUser(): Promise<InventoryAndUser> {
  try {
    const supabase = await createClient();

    const [{ email, roleName, permissions }, { data, error }, { counts, failed }] = await Promise.all([
      getCurrentUser(supabase),
      supabase
        .from("product_stock")
        .select("*")
        .order("created_at", { ascending: false }),
      getPieceCounts(supabase),
    ]);

    if (error) {
      console.error("Error fetching inventory:", error);
    }

    const items = (data || []).map((item: InventoryItem) => hideOtherCounts(item, email, permissions.canConfirm));

    return { items, pieceCounts: counts, pieceCountsFailed: failed, email, roleName, permissions };
  } catch (error) {
    console.error("Error fetching inventory:", error);
    return {
      items: [],
      pieceCounts: [],
      pieceCountsFailed: true,
      email: "Unknown",
      roleName: "viewer",
      permissions: NO_STOCK_PERMISSIONS,
    };
  }
}

export default async function ListaInventario() {
  const { items: inventory, pieceCounts, pieceCountsFailed, email: currentUserEmail, roleName, permissions } =
    await getInventoryAndUser();

  return (
    <PageShell permissions={permissions} welcome={{ email: currentUserEmail, roleName }}>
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
              <PiecesTable counts={pieceCounts} scanLink={<ScanLink permissions={permissions} isPrimary />} />
            )
          }
          manual={
            <>
              <div className="flex items-center justify-between mb-6">
                <p className="text-gray-600 dark:text-gray-400">
                  {inventory.length} {inventory.length === 1 ? "registro" : "registros"} en total
                </p>
                {permissions.canCreate && (
                  <Link
                    href="/"
                    className="btn btn-primary btn-md flex items-center gap-2"
                  >
                    <svg
                      className="w-5 h-5"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M12 4v16m8-8H4"
                      />
                    </svg>
                    Agregar
                  </Link>
                )}
              </div>
              <InventoryListClient initialItems={inventory} currentUserEmail={currentUserEmail} permissions={permissions} />
            </>
          }
        />
      </div>
    </PageShell>
  );
}

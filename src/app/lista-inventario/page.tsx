import Link from "next/link";
import { InventoryListClient } from "@/components/inventory";
import { PageShell } from "@/components/PageShell";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { NO_STOCK_PERMISSIONS, type StockPermissions } from "@/app/lib/auth/permissions";
import { hideOtherCounts } from "@/app/lib/inventory/counts";
import type { InventoryItem } from "@/types/inventory";

async function getInventoryAndUser(): Promise<{ items: InventoryItem[]; email: string; roleName: string; permissions: StockPermissions }> {
  try {
    const supabase = await createClient();

    const [{ email, roleName, permissions }, { data, error }] = await Promise.all([
      getCurrentUser(supabase),
      supabase
        .from("product_stock")
        .select("*")
        .order("created_at", { ascending: false }),
    ]);

    if (error) {
      console.error("Error fetching inventory:", error);
    }

    const items = (data || []).map((item: InventoryItem) => hideOtherCounts(item, email, permissions.canConfirm));

    return { items, email, roleName, permissions };
  } catch (error) {
    console.error("Error fetching inventory:", error);
    return { items: [], email: "Unknown", roleName: "viewer", permissions: NO_STOCK_PERMISSIONS };
  }
}

export default async function ListaInventario() {
  const { items: inventory, email: currentUserEmail, roleName, permissions } = await getInventoryAndUser();

  return (
    <PageShell permissions={permissions} welcome={{ email: currentUserEmail, roleName }}>
      <div className="card p-6 md:p-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-2xl font-semibold text-gray-900 dark:text-white">
              Lista de Inventario
            </h2>
            <p className="mt-1 text-gray-600 dark:text-gray-400">
              {inventory.length} {inventory.length === 1 ? "registro" : "registros"} en total
            </p>
          </div>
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
      </div>
    </PageShell>
  );
}

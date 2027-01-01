"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { InventoryItem } from "@/types/inventory";
import type { StockPermissions } from "@/app/lib/auth/permissions";
import type { Area } from "@/app/lib/racks/areas";
import { useInventoryCheck } from "@/components/access/InventoryGuard";
import { InventoryTable } from "./InventoryTable";
import { StockSearch } from "./StockSearch";
import { matchesStockSearch } from "@/app/lib/inventory/search";

interface InventoryListClientProps {
  initialItems: InventoryItem[];
  areas: Area[];
  currentUserEmail: string;
  permissions: StockPermissions;
}

export function InventoryListClient({ initialItems, areas, currentUserEmail, permissions }: InventoryListClientProps) {
  const router = useRouter();
  const checkAccess = useInventoryCheck();
  const [items, setItems] = useState<InventoryItem[]>(initialItems);
  const [query, setQuery] = useState("");
  const shown = items.filter(({ etiquetado, ubicacion }) => matchesStockSearch(query, etiquetado, ubicacion));

  const handleUpdate = async (id: string, data: Partial<InventoryItem>) => {
    const response = await fetch(`/api/inventory/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const error = await response.json();
      if (response.status === 409 && error.current?.id === id) {
        setItems((prev) => prev.map((item) => (item.id === id ? error.current : item)));
        if (data.confirmado_por === undefined) {
          throw new Error("El registro cambió. Cierra el editor y revisa los datos actuales antes de editar de nuevo.");
        }
      }
      if (response.status === 403) checkAccess();
      throw new Error(error.error || "Error al actualizar el registro");
    }

    const updatedItem = await response.json();
    setItems((prev) =>
      prev.map((item) => (item.id === id ? updatedItem : item))
    );
    router.refresh();
  };

  const handleDelete = async (id: string) => {
    const response = await fetch(`/api/inventory/${id}`, {
      method: "DELETE",
    });

    if (!response.ok) {
      const error = await response.json();
      if (response.status === 403) checkAccess();
      throw new Error(error.error || "Error al eliminar el registro");
    }

    setItems((prev) => prev.filter((item) => item.id !== id));
    router.refresh();
  };

  const handleToggleVerified = async (id: string, verified: boolean) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;

    await handleUpdate(id, {
      updated_at: item.updated_at,
      confirmado_por: verified ? "pending" : null,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StockSearch query={query} onChange={setQuery} />
        <p role="status" className="text-sm tabular-nums text-gray-600 dark:text-gray-400">
          {query.trim() ? `${shown.length} de ${items.length} registros` : `${items.length} registros en total`}
        </p>
      </div>
      {items.length > 0 && shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-gray-600 dark:border-gray-600 dark:text-gray-400">No hay coincidencias. Prueba con otro producto o ubicación.</p>
      ) : (
        <InventoryTable
          items={shown}
          areas={areas}
          currentUserEmail={currentUserEmail}
          permissions={permissions}
          onUpdate={handleUpdate}
          onDelete={handleDelete}
          onToggleVerified={handleToggleVerified}
        />
      )}
    </div>
  );
}

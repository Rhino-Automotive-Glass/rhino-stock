import type { Metadata } from "next";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { RackManager } from "@/components/racks/RackManager";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { hideOtherCounts } from "@/app/lib/inventory/counts";
import { getPieceCounts } from "@/app/lib/pieces/counts";
import { getAreas } from "@/app/lib/racks/areas";
import { summarizeStock } from "@/app/lib/racks/stock";
import type { InventoryItem } from "@/types/inventory";

export const metadata: Metadata = { title: "Racks - Primeko Stock" };

export default async function RacksPage() {
  const supabase = await createClient();
  const { email, permissions } = await getCurrentUser(supabase);

  if (!permissions.canManageRacks) {
    return (
      <PageShell permissions={permissions}>
        <PageTitle title="Racks">Tu cuenta no puede cambiar los racks.</PageTitle>
      </PageShell>
    );
  }

  const [{ areas, failed }, pieces, typed] = await Promise.all([
    getAreas(supabase),
    getPieceCounts(supabase),
    supabase.from("product_stock").select("etiquetado, ubicacion, unidades, unidades_2, contado_por, contado_por_2"),
  ]);

  // The manual count is blind: only those who can confirm it see everybody's numbers.
  const counted = (typed.data ?? []).map((row) => hideOtherCounts(row as InventoryItem, email, permissions.canConfirm));
  const racks = areas.flatMap((area) => area.racks.map(({ name }) => name));
  const { byRack, elsewhere } = summarizeStock(pieces.counts, counted, racks);

  return (
    <PageShell permissions={permissions}>
      <PageTitle title="Racks">Las áreas del almacén, sus racks y lo que hay en cada uno</PageTitle>
      {failed || pieces.failed || typed.error ? (
        <ErrorMessage>No se pudieron cargar los racks. Recarga la página.</ErrorMessage>
      ) : (
        <RackManager areas={areas} stock={byRack} elsewhere={elsewhere} />
      )}
    </PageShell>
  );
}

import type { Metadata } from "next";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { RackManager } from "@/components/racks/RackManager";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { getPieceCounts } from "@/app/lib/pieces/counts";
import { normalizeRack } from "@/app/lib/pieces/labels";
import { getAreas } from "@/app/lib/racks/areas";

export const metadata: Metadata = { title: "Racks - Primeko Stock" };

export default async function RacksPage() {
  const supabase = await createClient();
  const { permissions } = await getCurrentUser(supabase);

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
    supabase.from("product_stock").select("ubicacion"),
  ]);

  // How many pieces and typed rows each rack has. The units of a typed row are
  // not shown: somebody may still have to count them without knowing.
  const usage: Record<string, { pieces: number; rows: number }> = {};
  const inRack = (name: string) => (usage[name] ??= { pieces: 0, rows: 0 });
  for (const { ubicacion, piezas } of pieces.counts) inRack(ubicacion).pieces += piezas;
  for (const { ubicacion } of typed.data ?? []) inRack(normalizeRack(ubicacion) ?? "").rows += 1;

  return (
    <PageShell permissions={permissions}>
      <PageTitle title="Racks">Las áreas del almacén y los racks de cada una</PageTitle>
      {failed || pieces.failed || typed.error ? (
        <ErrorMessage>No se pudieron cargar los racks. Recarga la página.</ErrorMessage>
      ) : (
        <RackManager areas={areas} usage={usage} />
      )}
    </PageShell>
  );
}

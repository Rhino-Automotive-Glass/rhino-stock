import type { Metadata } from "next";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ScanIn } from "@/components/pieces/ScanIn";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { getPieceCounts } from "@/app/lib/pieces/counts";
import { normalizeRack } from "@/app/lib/pieces/labels";

export const metadata: Metadata = { title: "Escanear piezas - Rhino Stock" };

export default async function ScanPage() {
  const supabase = await createClient();
  const { userId, permissions } = await getCurrentUser(supabase);

  if (!userId || !permissions.canScan) {
    return (
      <PageShell permissions={permissions}>
        <PageTitle title="Escanear piezas">Tu cuenta no puede escanear piezas.</PageTitle>
      </PageShell>
    );
  }

  // Suggestions only: if one of these fails, the rack can still be typed.
  const [{ counts }, { data: typedRows }] = await Promise.all([
    getPieceCounts(supabase),
    supabase.from("product_stock").select("ubicacion"),
  ]);
  const racks = [...counts, ...(typedRows ?? [])]
    .map(({ ubicacion }) => normalizeRack(ubicacion ?? ""))
    .filter((rack) => rack !== null);

  return (
    <PageShell permissions={permissions}>
      <PageTitle title="Escanear piezas" />
      <ScanIn userId={userId} racks={[...new Set(racks)].sort((a, b) => a.localeCompare(b, "es", { numeric: true }))} />
    </PageShell>
  );
}

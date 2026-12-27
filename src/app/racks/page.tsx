import { loadManualCounts } from "@/app/lib/inventory/load";
import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { ModeLinks } from "@/components/pieces/ModeLinks";
import { MovePieces } from "@/components/pieces/MovePieces";
import { ScanIn } from "@/components/pieces/ScanIn";
import { ScanOut } from "@/components/pieces/ScanOut";
import { RackManager } from "@/components/racks/RackManager";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { hideOtherCounts } from "@/app/lib/inventory/counts";
import { getPieceCounts } from "@/app/lib/pieces/counts";
import { getHand } from "@/app/lib/pieces/hand";
import { normalizeRack } from "@/app/lib/pieces/labels";
import { getAreas } from "@/app/lib/racks/areas";
import { summarizeStock } from "@/app/lib/racks/stock";
import type { InventoryItem } from "@/types/inventory";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Racks") };

/**
 * Racks: the warehouse map, where pieces go into racks (Entrada: a new piece
 * with its label printed, or one already labelled, scanned), from rack to rack
 * through a person's hand (Mover) and out of them (Salida). Who manages racks
 * also changes them here.
 * ?rack=A14 opens with that rack chosen; ?modo=mover opens Mover; ?modo=salida opens Salida.
 */
export default async function RacksPage({
  searchParams,
}: {
  searchParams: Promise<{ modo?: string | string[]; rack?: string | string[] }>;
}) {
  const { modo, rack } = await searchParams;
  const supabase = await createClient();
  const { userId, email, role, permissions } = await getCurrentUser(supabase);
  const welcome = { email, role };
  const canScan = userId !== null && permissions.canScan;

  if (!canScan && !permissions.canManageRacks) {
    return (
      <PageShell permissions={permissions} welcome={welcome}>
        <PageTitle title="Racks">
          Tu cuenta no puede registrar piezas. Consulta las existentes en{" "}
          <Link href="/lista-inventario" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
            Inventario
          </Link>
          .
        </PageTitle>
      </PageShell>
    );
  }

  if (canScan && modo === "salida") {
    return (
      <PageShell permissions={permissions} welcome={welcome}>
        <PageTitle title="Racks">Lo que hay en cada rack, y las piezas que entran y salen</PageTitle>
        <ModeLinks mode="out">
          <ScanOut userId={userId} />
        </ModeLinks>
      </PageShell>
    );
  }

  // The manual count is blind: only who manages racks gets it on the map, and
  // only those who can confirm it see everybody's numbers.
  const isMoving = canScan && modo === "mover";
  const [{ areas, failed }, pieces, typed, held] = await Promise.all([
    getAreas(supabase),
    getPieceCounts(supabase),
    permissions.canManageRacks
      ? loadManualCounts(supabase)
      : Promise.resolve({ data: [], error: null }),
    isMoving ? getHand(supabase, email) : Promise.resolve({ hand: [], failed: false }),
  ]);
  const counted = (typed.data ?? []).map((row: InventoryItem) => hideOtherCounts(row, email, permissions.canConfirm));
  const racks = areas.flatMap((area) => area.racks.map(({ name }) => name));
  const { byRack, elsewhere } = summarizeStock(pieces.counts, counted, racks);
  const chosen = typeof rack === "string" ? normalizeRack(rack) : null;
  const hasFailed = failed || pieces.failed || typed.error !== null || held.failed;
  const couldNotLoad = <ErrorMessage>No se pudieron cargar los racks. Recarga la página.</ErrorMessage>;

  if (isMoving) {
    return (
      <PageShell permissions={permissions} welcome={welcome}>
        <PageTitle title="Racks">Lo que hay en cada rack, y las piezas que entran y salen</PageTitle>
        <ModeLinks mode="move">
          {hasFailed ? (
            couldNotLoad
          ) : (
            <MovePieces
              userId={userId}
              hand={held.hand}
              areas={areas}
              stock={byRack}
              elsewhere={elsewhere}
              canManageRacks={permissions.canManageRacks}
            />
          )}
        </ModeLinks>
      </PageShell>
    );
  }

  return (
    <PageShell permissions={permissions} welcome={welcome}>
      <PageTitle title="Racks">
        {canScan
          ? "Lo que hay en cada rack, y las piezas que entran y salen"
          : "Las áreas del almacén, sus racks y lo que hay en cada uno"}
      </PageTitle>
      {canScan ? (
        <ModeLinks mode="in">
          {hasFailed ? (
            couldNotLoad
          ) : (
            <ScanIn
              userId={userId}
              areas={areas}
              stock={byRack}
              elsewhere={elsewhere}
              initialRack={chosen !== null && racks.includes(chosen) ? chosen : null}
              canPrint={permissions.canPrint}
              canManageRacks={permissions.canManageRacks}
            />
          )}
        </ModeLinks>
      ) : hasFailed ? (
        couldNotLoad
      ) : (
        <RackManager areas={areas} stock={byRack} elsewhere={elsewhere} canManage />
      )}
    </PageShell>
  );
}

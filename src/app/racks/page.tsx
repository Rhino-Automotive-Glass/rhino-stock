import { loadManualCounts } from "@/app/lib/inventory/load";
import type { Metadata } from "next";
import Link from "next/link";
import { InventoryGuard } from "@/components/access/InventoryGuard";
import { NoAccess } from "@/components/access/NoAccess";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { ModeLinks } from "@/components/pieces/ModeLinks";
import { MovePieces } from "@/components/pieces/MovePieces";
import { ScanIn } from "@/components/pieces/ScanIn";
import { ScanOut } from "@/components/pieces/ScanOut";
import { RackManager } from "@/components/racks/RackManager";
import { createClient } from "@/app/lib/supabase/server";
import { inventoryAccess } from "@/app/lib/auth/inventory-access";
import { getCurrentUser } from "@/app/lib/auth/user";
import { hideOtherCounts } from "@/app/lib/inventory/counts";
import { getPieceCounts } from "@/app/lib/pieces/counts";
import { getHand, getHandNumbers } from "@/app/lib/pieces/hand";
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
 * also changes them here. What the racks hold is for who may see the inventory;
 * scanning and managing racks work without it, by number and by name.
 * ?rack=A14 opens with that rack chosen; ?modo=mover opens Mover; ?modo=salida opens Salida.
 */
export default async function RacksPage({
  searchParams,
}: {
  searchParams: Promise<{ modo?: string | string[]; rack?: string | string[] }>;
}) {
  const { modo, rack } = await searchParams;
  const supabase = await createClient();
  const user = await getCurrentUser(supabase);
  const { userId, email, role, permissions, isChecked } = user;
  const { canView } = permissions;
  const access = inventoryAccess(user);
  const welcome = { email, role };
  const canScan = userId !== null && permissions.canScan;

  if (!canScan && !permissions.canManageRacks) {
    return (
      <PageShell permissions={permissions} welcome={welcome}>
        <NoAccess title="Racks" isChecked={isChecked}>
          Tu cuenta no puede registrar piezas.
          {canView && (
            <>
              {" "}Consulta las existentes en{" "}
              <Link href="/lista-inventario" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
                Inventario
              </Link>
              .
            </>
          )}
        </NoAccess>
      </PageShell>
    );
  }

  if (canScan && modo === "salida") {
    return (
      <PageShell permissions={permissions} welcome={welcome} operationMode="out">
        <PageTitle title="Salida">Registra las piezas vendidas o rotas que salen del inventario.</PageTitle>
        <InventoryGuard access={access} hides="parts">
          <ModeLinks mode="out">
            <ScanOut userId={userId} canView={canView} />
          </ModeLinks>
        </InventoryGuard>
      </PageShell>
    );
  }

  // Without the permission nothing is asked and nothing is shown as empty.
  // The manual count is blind: only who manages racks gets it on the map, and
  // only those who can confirm it see everybody's numbers.
  const isMoving = canScan && modo === "mover";
  const [{ areas, failed }, pieces, typed, held] = await Promise.all([
    getAreas(supabase),
    canView ? getPieceCounts(supabase) : Promise.resolve({ counts: [], failed: false }),
    canView && permissions.canManageRacks
      ? loadManualCounts(supabase)
      : Promise.resolve({ data: [], error: null }),
    isMoving ? (canView ? getHand(supabase, email) : getHandNumbers(supabase)) : Promise.resolve({ hand: [], failed: false }),
  ]);
  const counted = (typed.data ?? []).map((row: InventoryItem) => hideOtherCounts(row, email, permissions.canConfirm));
  const racks = areas.flatMap((area) => area.racks.map(({ name }) => name));
  const { byRack, elsewhere } = summarizeStock(pieces.counts, counted, racks);
  const stock = canView ? byRack : null;
  const chosen = typeof rack === "string" ? normalizeRack(rack) : null;
  const hasFailed = failed || pieces.failed || typed.error !== null || held.failed;
  const couldNotLoad = <ErrorMessage>No se pudieron cargar los racks. Recarga la página.</ErrorMessage>;

  if (isMoving) {
    return (
      <PageShell permissions={permissions} welcome={welcome} operationMode="move">
        <PageTitle title="Mover piezas">Levanta piezas y déjalas en el rack de destino cuando llegues.</PageTitle>
        <InventoryGuard access={access} hides="parts">
          <ModeLinks mode="move">
            {hasFailed ? (
              couldNotLoad
            ) : (
              <MovePieces
                userId={userId}
                // Without a role the database gives nobody's hand, not even the own one.
                hand={role.status === "none" ? null : held.hand}
                areas={areas}
                stock={stock}
                elsewhere={elsewhere}
                canManageRacks={permissions.canManageRacks}
              />
            )}
          </ModeLinks>
        </InventoryGuard>
      </PageShell>
    );
  }

  return (
    <PageShell permissions={permissions} welcome={welcome} operationMode={canScan ? "in" : undefined}>
      <PageTitle title="Racks">
        {canScan
          ? (canView ? "Elige un rack para consultar su contenido o registrar una entrada." : "Elige el rack donde vas a registrar una entrada.")
          : canView
            ? "Las áreas del almacén, sus racks y lo que hay en cada uno"
            : "Las áreas del almacén y sus racks"}
      </PageTitle>
      <InventoryGuard access={access} hides="parts">
        {canScan ? (
          <ModeLinks mode="in">
            {hasFailed ? (
              couldNotLoad
            ) : (
              <ScanIn
                userId={userId}
                areas={areas}
                stock={stock}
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
          <RackManager areas={areas} stock={stock} elsewhere={elsewhere} canManage />
        )}
      </InventoryGuard>
    </PageShell>
  );
}

import Link from "next/link";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { ModeLinks } from "@/components/pieces/ModeLinks";
import { ScanIn } from "@/components/pieces/ScanIn";
import { ScanOut } from "@/components/pieces/ScanOut";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { getPieceCounts } from "@/app/lib/pieces/counts";
import { normalizeRack } from "@/app/lib/pieces/labels";
import { getAreas } from "@/app/lib/racks/areas";
import { summarizeStock } from "@/app/lib/racks/stock";

/**
 * Registrar: pieces go into racks (a new piece with its label printed, or one
 * already labelled, scanned) and out of them (Salida).
 * ?rack=A14 opens with that rack chosen; ?modo=salida opens Salida.
 */
export default async function RegistrarPage({
  searchParams,
}: {
  searchParams: Promise<{ modo?: string | string[]; rack?: string | string[] }>;
}) {
  const { modo, rack } = await searchParams;
  const supabase = await createClient();
  const { userId, email, roleName, permissions } = await getCurrentUser(supabase);
  const welcome = { email, roleName };

  if (!userId || !permissions.canScan) {
    return (
      <PageShell permissions={permissions} welcome={welcome}>
        <PageTitle title="Registrar">
          Tu cuenta no puede registrar piezas. Consulta las existentes en{" "}
          <Link href="/lista-inventario" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
            Inventario
          </Link>
          .
        </PageTitle>
      </PageShell>
    );
  }

  if (modo === "salida") {
    return (
      <PageShell permissions={permissions} welcome={welcome}>
        <PageTitle title="Registrar" />
        <ModeLinks isOut />
        <ScanOut userId={userId} />
      </PageShell>
    );
  }

  const [{ areas, failed }, pieces] = await Promise.all([getAreas(supabase), getPieceCounts(supabase)]);
  const racks = areas.flatMap((area) => area.racks.map(({ name }) => name));
  // Labelled pieces only: the manual count is blind, and this is for everyone who scans.
  const { byRack } = summarizeStock(pieces.counts, [], racks);
  const chosen = typeof rack === "string" ? normalizeRack(rack) : null;

  return (
    <PageShell permissions={permissions} welcome={welcome}>
      <PageTitle title="Registrar" />
      <ModeLinks isOut={false} />
      {failed || pieces.failed ? (
        <ErrorMessage>No se pudieron cargar los racks. Recarga la página.</ErrorMessage>
      ) : (
        <ScanIn
          userId={userId}
          areas={areas}
          stock={byRack}
          initialRack={chosen !== null && racks.includes(chosen) ? chosen : null}
          canPrint={permissions.canPrint}
          canManageRacks={permissions.canManageRacks}
        />
      )}
    </PageShell>
  );
}

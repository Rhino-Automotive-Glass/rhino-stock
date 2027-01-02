import type { Metadata } from "next";
import { inventoryAccess } from "@/app/lib/auth/inventory-access";
import { getCurrentUser } from "@/app/lib/auth/user";
import { branding, pageTitle } from "@/app/lib/deployment";
import { getAreas } from "@/app/lib/racks/areas";
import { createClient } from "@/app/lib/supabase/server";
import { InventoryGuard } from "@/components/access/InventoryGuard";
import { NoAccess } from "@/components/access/NoAccess";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ScanBatch } from "@/components/pieces/ScanBatch";

export const metadata: Metadata = { title: pageTitle(branding, "Escanear") };

export default async function ScanPage() {
  const supabase = await createClient();
  const user = await getCurrentUser(supabase);
  const { permissions, userId, email, role } = user;
  const locations = userId && permissions.canScan ? await getAreas(supabase) : null;

  return (
    <PageShell permissions={permissions} welcome={{ email, role }}>
      {userId && locations ? (
        <>
          <PageTitle title="Escanear">
            Escanea las etiquetas y elige qué hacer con cada grupo. Solo se guarda lo que confirmes.
          </PageTitle>
          <InventoryGuard access={inventoryAccess(user)} hides="parts">
            <ScanBatch key={userId} userId={userId} canView={permissions.canView} {...locations} />
          </InventoryGuard>
        </>
      ) : (
        <NoAccess title="Escanear" isChecked={user.isChecked}>Tu cuenta no puede registrar piezas.</NoAccess>
      )}
    </PageShell>
  );
}

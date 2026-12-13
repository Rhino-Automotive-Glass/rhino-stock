import Link from "next/link";
import { InventoryForm } from "@/components/inventory";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ScanLink } from "@/components/pieces/ScanLink";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";

export default async function Home() {
  const supabase = await createClient();
  const { email, roleName, permissions } = await getCurrentUser(supabase);

  if (!permissions.canCreate) {
    return (
      <PageShell permissions={permissions} welcome={{ email, roleName }}>
        <PageTitle title="Registro de Inventario">
          Tu cuenta no puede registrar piezas. Consulta las existentes en{" "}
          <Link href="/lista-inventario" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
            Inventario
          </Link>
          .
        </PageTitle>
      </PageShell>
    );
  }

  return (
    <PageShell permissions={permissions} welcome={{ email, roleName }}>
      <PageTitle title="Registro de Inventario">
        Complete los siguientes campos para registrar una pieza de vidrio automotriz
      </PageTitle>
      {permissions.canScan && (
        <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3">
          <p className="text-gray-900 dark:text-white">¿La pieza tiene etiqueta QR? Agrégala con la cámara.</p>
          <ScanLink permissions={permissions} />
        </div>
      )}
      <div className="card p-6 md:p-8">
        <InventoryForm />
      </div>
    </PageShell>
  );
}

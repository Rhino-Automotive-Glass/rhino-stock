import type { Metadata } from "next";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { LabelForm } from "@/components/pieces/LabelForm";
import { ScanLink } from "@/components/pieces/ScanLink";
import { UnscannedLabels } from "@/components/pieces/UnscannedLabels";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";

export const metadata: Metadata = { title: "Etiquetas QR - Rhino Stock" };

const MAX_LISTED = 200;

export default async function LabelsPage() {
  const supabase = await createClient();
  const { permissions } = await getCurrentUser(supabase);

  if (!permissions.canPrint) {
    return (
      <PageShell permissions={permissions}>
        <PageTitle title="Etiquetas QR">Tu cuenta no puede imprimir etiquetas.</PageTitle>
      </PageShell>
    );
  }

  const { data, count, error } = await supabase
    .from("stock_pieces")
    .select("*", { count: "exact" })
    .eq("status", "printed")
    .order("id", { ascending: false })
    .limit(MAX_LISTED);

  if (error) console.error("Error fetching unscanned labels:", error);

  return (
    <PageShell permissions={permissions}>
      <PageTitle title="Etiquetas QR">Imprime una etiqueta para cada pieza que pasó la revisión</PageTitle>
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="card p-6 md:p-8">
          <LabelForm />
        </div>
        {error ? (
          <ErrorMessage>No se pudieron cargar las etiquetas sin escanear.</ErrorMessage>
        ) : (
          <UnscannedLabels
            pieces={data}
            total={count ?? data.length}
            scanLink={<ScanLink permissions={permissions} />}
          />
        )}
      </div>
    </PageShell>
  );
}

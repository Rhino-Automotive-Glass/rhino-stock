import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { LabelSheet } from "@/components/pieces/LabelSheet";
import { PrintButton } from "@/components/pieces/PrintButton";
import { ScanLink } from "@/components/pieces/ScanLink";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { parseTypedPiece } from "@/app/lib/pieces/labels";
import { isUuid } from "@/app/lib/pieces/uuid";
import type { StockPiece } from "@/types/pieces";

export const metadata: Metadata = { title: "Imprimir etiquetas - Rhino Stock" };

/** ?lote=<batch> prints everything from one order, ?pieza=<number> a single label. */
export default async function PrintLabelsPage({
  searchParams,
}: {
  searchParams: Promise<{ lote?: string | string[]; pieza?: string | string[] }>;
}) {
  const { lote, pieza } = await searchParams;
  const supabase = await createClient();
  const { permissions } = await getCurrentUser(supabase);

  const pieceId = typeof pieza === "string" ? parseTypedPiece(pieza) : null;
  let pieces: StockPiece[] = [];
  let failed = false;

  if (permissions.canPrint && (isUuid(lote) || pieceId !== null)) {
    const labels = supabase.from("stock_pieces").select("*").neq("status", "cancelled").order("id");
    const { data, error } = await (isUuid(lote) ? labels.eq("batch_id", lote) : labels.eq("id", pieceId));
    if (error) console.error("Error fetching labels to print:", error);
    pieces = data ?? [];
    failed = error !== null;
  }

  return (
    <PageShell permissions={permissions}>
      <div className="mb-6 flex flex-wrap items-center gap-4 print:hidden">
        {pieces.length > 0 && <PrintButton />}
        <Link
          href="/etiquetas"
          className="btn btn-md border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
        >
          Volver a etiquetas
        </Link>
        {pieces.length > 0 && <ScanLink permissions={permissions} />}
        {!permissions.canPrint ? (
          <p>Tu cuenta no puede imprimir etiquetas.</p>
        ) : failed ? (
          <ErrorMessage>No se pudieron cargar las etiquetas. Recarga la página para intentar de nuevo.</ErrorMessage>
        ) : pieces.length === 0 ? (
          <p>No hay etiquetas para imprimir.</p>
        ) : (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            En el diálogo de impresión elige la impresora de etiquetas, escala 100 % y sin márgenes.
          </p>
        )}
      </div>
      {pieces.length > 0 && <LabelSheet pieces={pieces} />}
    </PageShell>
  );
}

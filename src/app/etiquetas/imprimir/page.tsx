import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { LabelSheet } from "@/components/pieces/LabelSheet";
import { PrintButton } from "@/components/pieces/PrintButton";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { normalizeRack, parseTypedPiece } from "@/app/lib/pieces/labels";
import { isUuid } from "@/app/lib/pieces/uuid";
import type { StockPiece } from "@/types/pieces";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Imprimir etiquetas") };

/**
 * ?lote=<batch> prints everything from one order, ?pieza=<number> a single label.
 * &rack=<rack>: printed while adding to that rack in Racks, which it goes back to with the rack chosen.
 */
export default async function PrintLabelsPage({
  searchParams,
}: {
  searchParams: Promise<{ lote?: string | string[]; pieza?: string | string[]; rack?: string | string[] }>;
}) {
  const { lote, pieza, rack } = await searchParams;
  const fromRack = typeof rack === "string" ? normalizeRack(rack) : null;
  const supabase = await createClient();
  const { permissions, userId } = await getCurrentUser(supabase);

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
        {userId && pieces.length > 0 && <PrintButton userId={userId} batchId={pieces[0].batch_id} />}
        <Link
          href={fromRack === null ? "/etiquetas" : `/racks?rack=${encodeURIComponent(fromRack)}`}
          className="btn btn-md border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
        >
          {fromRack === null ? "Volver a etiquetas" : `Volver al rack ${fromRack}`}
        </Link>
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

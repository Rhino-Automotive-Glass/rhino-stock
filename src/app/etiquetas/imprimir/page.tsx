import type { Metadata } from "next";
import Link from "next/link";
import { InventoryGuard } from "@/components/access/InventoryGuard";
import { PageShell } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { LabelSheet, type PrintedLabel } from "@/components/pieces/LabelSheet";
import { PrintButton } from "@/components/pieces/PrintButton";
import { createClient } from "@/app/lib/supabase/server";
import { inventoryAccess } from "@/app/lib/auth/inventory-access";
import { getCurrentUser } from "@/app/lib/auth/user";
import { normalizeRack, parseTypedPiece } from "@/app/lib/pieces/labels";
import { isUuid } from "@/app/lib/pieces/uuid";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Imprimir etiquetas") };

/**
 * ?lote=<batch> prints everything from one order, ?pieza=<number> a single label.
 * Who may not see the inventory gets only the labels they printed or reprinted themselves.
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
  const user = await getCurrentUser(supabase);
  const { permissions, userId, isChecked, role } = user;

  const pieceId = typeof pieza === "string" ? parseTypedPiece(pieza) : null;
  let pieces: PrintedLabel[] = [];
  let failed = false;

  if (permissions.canPrint && (isUuid(lote) || pieceId !== null)) {
    const columns = "id, etiquetado, created_at, batch_id";
    const listed = () => {
      const labels = supabase.from("stock_pieces").select(columns).neq("status", "cancelled").order("id");
      return isUuid(lote) ? labels.eq("batch_id", lote) : labels.eq("id", pieceId);
    };
    const own = () =>
      supabase.rpc("stock_labels_to_print", isUuid(lote) ? { p_batch_id: lote } : { p_piece_id: pieceId }).order("id");
    const { data, error } = await (permissions.canView ? listed() : own());
    if (error) console.error("Error fetching labels to print:", error);
    pieces = (data ?? []) as PrintedLabel[];
    failed = error !== null;
  }

  return (
    <PageShell permissions={permissions}>
      <InventoryGuard access={inventoryAccess(user)} hides="nothing">
        <div className="mb-6 flex flex-wrap items-center gap-4 print:hidden">
          {userId && pieces.length > 0 && <PrintButton userId={userId} batchId={pieces[0].batch_id} />}
          <Link
            href={fromRack === null ? "/etiquetas" : `/racks?rack=${encodeURIComponent(fromRack)}`}
            className="btn btn-md border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
          >
            {fromRack === null ? "Volver a etiquetas" : `Volver al rack ${fromRack}`}
          </Link>
          {!isChecked ? (
            <ErrorMessage>No se pudo comprobar tu permiso. Recarga la página para intentar de nuevo.</ErrorMessage>
          ) : !permissions.canPrint ? (
            <p>Tu cuenta no puede imprimir etiquetas.</p>
          ) : failed ? (
            <ErrorMessage>No se pudieron cargar las etiquetas. Recarga la página para intentar de nuevo.</ErrorMessage>
          ) : pieces.length === 0 ? (
            <p>
              {permissions.canView
                ? "No hay etiquetas para imprimir."
                : role.status === "none"
                  ? "Tu cuenta todavía no tiene un rol, y sin él no se pueden mostrar las etiquetas. Pide a un administrador que te asigne uno."
                  : "Aquí solo aparecen las etiquetas que tú imprimiste o reimprimiste. Para otra, abre su número en Etiquetas QR y presiona Reimprimir."}
            </p>
          ) : (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              En el diálogo de impresión elige la impresora de etiquetas, escala 100 % y sin márgenes.
            </p>
          )}
        </div>
        {pieces.length > 0 && <LabelSheet pieces={pieces} />}
      </InventoryGuard>
    </PageShell>
  );
}

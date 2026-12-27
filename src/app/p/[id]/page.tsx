import type { Metadata } from "next";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { PieceCorrection } from "@/components/pieces/CorrectionPanel";
import { ReprintButton } from "@/components/pieces/ReprintButton";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { formatPieceNumber, parseTypedPiece } from "@/app/lib/pieces/labels";
import { describeEvent, describeStatus, formatDateTime } from "@/app/lib/pieces/text";
import type { PieceEvent, StockPiece } from "@/types/pieces";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Pieza") };

/** The page a QR code opens. */
export default async function PiecePage({ params }: { params: Promise<{ id: string }> }) {
  const pieceId = parseTypedPiece((await params).id);
  const supabase = await createClient();

  const [{ permissions }, { data, error }] = await Promise.all([
    getCurrentUser(supabase),
    supabase
      .from("stock_pieces")
      .select(
        "*, stock_piece_events(id, action, ubicacion, actor, created_at, etiquetado_antes, etiquetado, rack_antes, mano_antes, sin_escaneo)"
      )
      .eq("id", pieceId ?? 0)
      .order("id", { referencedTable: "stock_piece_events", ascending: false })
      .maybeSingle(),
  ]);

  if (error || !data) {
    if (error) console.error("Error fetching piece:", error);
    return (
      <PageShell permissions={permissions}>
        {error ? (
          <ErrorMessage>No se pudo cargar la pieza. Recarga la página para intentar de nuevo.</ErrorMessage>
        ) : (
          <PageTitle title="Pieza">Esta etiqueta no existe.</PageTitle>
        )}
      </PageShell>
    );
  }

  const piece = data as StockPiece & { stock_piece_events: (PieceEvent & { id: number })[] };

  return (
    <PageShell permissions={permissions}>
      <PageTitle title={piece.etiquetado}>No. {formatPieceNumber(piece.id)}</PageTitle>
      <div className="card p-6 md:p-8 space-y-6 max-w-2xl">
        <p data-testid="status" className="text-lg font-medium text-gray-900 dark:text-white">
          {describeStatus(piece)}
        </p>
        {piece.status === "printed" && permissions.canScan && (
          <p className="text-gray-600 dark:text-gray-400">Todavía no está en el stock. Escanéala al ponerla en un rack.</p>
        )}

        <section aria-labelledby="historial">
          <h3 id="historial" className="text-sm font-medium text-gray-700 dark:text-gray-200">Historial</h3>
          <ol className="mt-2 divide-y divide-gray-200 dark:divide-gray-700">
            {piece.stock_piece_events.map((event) => (
              <li key={event.id} className="py-3">
                <span className="block text-gray-900 dark:text-white">{describeEvent(event)}</span>
                <span className="block text-sm text-gray-500 dark:text-gray-400 break-words">
                  {formatDateTime(event.created_at)} · {event.actor}
                </span>
              </li>
            ))}
          </ol>
        </section>

        {permissions.canPrint && piece.status !== "cancelled" && (
          <div className="flex flex-wrap items-start gap-2">
            <ReprintButton pieceId={piece.id} />
            {(piece.status === "printed" || piece.status === "in_rack" || piece.status === "in_hand") && (
              <PieceCorrection piece={piece} />
            )}
          </div>
        )}
      </div>
    </PageShell>
  );
}

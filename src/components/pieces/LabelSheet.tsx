import QRCode from "qrcode";
import { LABEL, formatPieceNumber } from "@/app/lib/pieces/labels";
import { labelUrl } from "@/app/lib/pieces/qr";
import { installation } from "@/app/lib/deployment";
import { formatDate } from "@/app/lib/pieces/text";
import type { StockPiece } from "@/types/pieces";

/** What a sticker says, and the order it was printed in. */
export type PrintedLabel = Pick<StockPiece, "id" | "etiquetado" | "created_at" | "batch_id">;

const GAP_MM = 2;
const TEXT_MM = LABEL.widthMm - LABEL.qrMm - 3 * GAP_MM;

// Bold capitals are about 0.7 times as wide as they are tall. Long codes shrink
// to fit one line, down to 3 mm, and wrap after that.
const codeSizeMm = (code: string) => Math.max(3, Math.min(5, TEXT_MM / (code.length * 0.7)));

// On paper there is one label per page and nothing else.
const styles = `
  @page { size: ${LABEL.widthMm}mm ${LABEL.heightMm}mm; margin: 0; }
  .label {
    box-sizing: border-box; width: ${LABEL.widthMm}mm; height: ${LABEL.heightMm}mm; padding: 0 ${GAP_MM}mm;
    display: flex; align-items: center; gap: ${GAP_MM}mm; overflow: hidden;
    background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif; line-height: 1.15;
  }
  .label-qr { flex: none; width: ${LABEL.qrMm}mm; height: ${LABEL.qrMm}mm; }
  .label-qr svg { display: block; width: 100%; height: 100%; }
  .label-text { min-width: 0; overflow-wrap: anywhere; }
  @media screen { .labels { display: flex; flex-wrap: wrap; gap: 4mm; } .label { border: 1px solid #cbd5e1; box-sizing: content-box; } }
  @media print {
    html, body { background: #fff !important; }
    .label:not(:last-child) { break-after: page; }
  }
`;

export async function LabelSheet({ pieces }: { pieces: PrintedLabel[] }) {
  // This installation's Stock origin (for Rhino, the address on every label
  // printed so far). Same size, same error correction as always.
  const codes = await Promise.all(
    pieces.map(({ id }) => QRCode.toString(labelUrl(id, installation), { type: "svg", errorCorrectionLevel: "Q", margin: 4 }))
  );

  return (
    <>
      <style>{styles}</style>
      <div className="labels">
        {pieces.map((piece, index) => (
          <div key={piece.id} className="label" data-testid="label">
            <div className="label-qr" dangerouslySetInnerHTML={{ __html: codes[index] }} />
            <div className="label-text">
              <div style={{ fontSize: `${codeSizeMm(piece.etiquetado)}mm`, fontWeight: 700 }}>{piece.etiquetado}</div>
              <div style={{ fontSize: "4mm" }}>No. {formatPieceNumber(piece.id)}</div>
              <div style={{ fontSize: "3mm" }}>{formatDate(piece.created_at)}</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

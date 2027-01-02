import QRCode from "qrcode";
import type { StockInstallation } from "../deployment/installation.ts";
import { labelUrl } from "./qr.ts";

/** The same QR for the printed sticker and its on-screen preview. */
export function labelSvg(pieceId: number, installation: Pick<StockInstallation, "stockOrigin">): Promise<string> {
  return QRCode.toString(labelUrl(pieceId, installation), { type: "svg", errorCorrectionLevel: "Q", margin: 4 });
}

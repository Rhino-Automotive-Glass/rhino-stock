/**
 * A code, name or barcode exactly as stored: every space shown, no case
 * changed, long ones broken instead of cut. Isolated (<bdi>), so that marks of
 * writing direction in a name do not turn around what is beside it.
 */
export function ProductText({ text, empty }: { text: string | null; empty?: string }) {
  if (!text) return <span className="italic text-gray-500 dark:text-gray-400">{empty}</span>;
  return <bdi className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</bdi>;
}

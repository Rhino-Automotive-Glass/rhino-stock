import type { PieceCount } from "@/app/lib/pieces/counts";

const sum = (counts: PieceCount[]) => counts.reduce((total, { piezas }) => total + piezas, 0);

/** Scanned pieces per product and rack, and the ones in somebody's hand. */
export function PiecesTable({ counts }: { counts: PieceCount[] }) {
  const total = sum(counts);
  const inHand = sum(counts.filter(({ holder }) => holder !== null));
  const inRacks = total - inHand;

  if (total === 0) {
    return <p className="py-8 text-center text-gray-500 dark:text-gray-400">Todavía no hay piezas escaneadas.</p>;
  }

  return (
    <>
      <p className="mb-4 text-gray-600 dark:text-gray-400">
        {inRacks} {inRacks === 1 ? "pieza en racks" : "piezas en racks"}
        {inHand > 0 && `, ${inHand} en mano`}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-400">
              <th scope="col" className="py-3 pr-4 font-medium">Producto</th>
              <th scope="col" className="py-3 pr-4 font-medium">Rack</th>
              <th scope="col" className="py-3 font-medium text-right">Piezas</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700 text-gray-900 dark:text-white">
            {counts.map(({ etiquetado, ubicacion, piezas, holder }) => (
              <tr key={`${etiquetado} ${ubicacion} ${holder}`}>
                <td className="py-3 pr-4 font-medium">{etiquetado}</td>
                <td className="py-3 pr-4 break-words">
                  {holder === null ? (
                    ubicacion
                  ) : (
                    <span className="text-amber-800 dark:text-amber-200">En mano de {holder}</span>
                  )}
                </td>
                <td className="py-3 text-right tabular-nums">{piezas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

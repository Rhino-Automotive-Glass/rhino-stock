import type { PieceCount } from "@/app/lib/pieces/counts";

export function PiecesTable({ counts, scanLink }: { counts: PieceCount[]; scanLink: React.ReactNode }) {
  const total = counts.reduce((sum, { piezas }) => sum + piezas, 0);

  if (total === 0) {
    return (
      <div className="py-8 flex flex-col items-center gap-4">
        <p className="text-center text-gray-500 dark:text-gray-400">Todavía no hay piezas escaneadas.</p>
        {scanLink}
      </div>
    );
  }

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-4">
        <p className="text-gray-600 dark:text-gray-400">
          {total} {total === 1 ? "pieza en racks" : "piezas en racks"}
        </p>
        {scanLink}
      </div>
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
            {counts.map(({ etiquetado, ubicacion, piezas }) => (
              <tr key={`${etiquetado} ${ubicacion}`}>
                <td className="py-3 pr-4 font-medium">{etiquetado}</td>
                <td className="py-3 pr-4">{ubicacion}</td>
                <td className="py-3 text-right tabular-nums">{piezas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

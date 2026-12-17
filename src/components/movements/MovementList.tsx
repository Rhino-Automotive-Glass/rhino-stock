import Link from "next/link";
import {
  actionLabel,
  dayKey,
  dayLabel,
  fromTo,
  placeText,
  productText,
  timeLabel,
  type MovementRow,
  type Tone,
} from "@/app/lib/movements/movements";
import { formatPieceNumber } from "@/app/lib/pieces/labels";

const toneClass: Record<Tone, string> = {
  in: "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300",
  up: "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200",
  down: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-200",
  out: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  label: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200",
};

function byDay(rows: MovementRow[]) {
  const days: { key: string; rows: MovementRow[] }[] = [];
  for (const row of rows) {
    const key = dayKey(row.created_at);
    if (days.at(-1)?.key !== key) days.push({ key, rows: [] });
    days.at(-1)!.rows.push(row);
  }
  return days;
}

function Action({ row }: { row: MovementRow }) {
  const { text, tone } = actionLabel(row.action);
  return (
    <>
      <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${toneClass[tone]}`}>
        {text}
      </span>
      {row.sin_escaneo && <span className="ml-1.5 text-xs text-gray-500 dark:text-gray-400">sin escanear</span>}
    </>
  );
}

function Piece({ row }: { row: MovementRow }) {
  return (
    <>
      <Link
        href={`/p/${row.piece_id}`}
        className="whitespace-nowrap font-medium text-sky-700 underline underline-offset-2 hover:text-sky-900 dark:text-sky-300"
      >
        No. {formatPieceNumber(row.piece_id)}
      </Link>{" "}
      <span className="break-words text-gray-700 dark:text-gray-300">{productText(row)}</span>
    </>
  );
}

/**
 * The events, newest first, grouped by day: a table on a wide screen, cards on a phone.
 */
export function MovementList({
  rows,
  areaOf,
  now,
}: {
  rows: MovementRow[];
  areaOf: ReadonlyMap<string, string>;
  now: Date;
}) {
  if (rows.length === 0) {
    return <p className="py-8 text-center text-gray-600 dark:text-gray-400">No hay movimientos con estos filtros.</p>;
  }
  const days = byDay(rows);
  const place = (row: MovementRow) => {
    const { from, to } = fromTo(row);
    return { from: placeText(from, areaOf), to: placeText(to, areaOf) };
  };

  return (
    <>
      <table aria-label="Movimientos" className="hidden w-full text-left text-sm lg:table">
        <thead>
          <tr className="border-b border-gray-200 text-xs text-gray-600 dark:border-gray-700 dark:text-gray-400">
            {["Hora", "Acción", "Pieza", "De", "A", "Persona"].map((name) => (
              <th key={name} scope="col" className="px-2 py-2 font-semibold">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        {days.map(({ key, rows: ofDay }) => (
          <tbody key={key} className="divide-y divide-gray-200 text-gray-900 dark:divide-gray-700 dark:text-white">
            <tr>
              <th
                scope="rowgroup"
                colSpan={6}
                className="bg-gray-50 px-2 py-1.5 text-xs font-semibold text-gray-600 first-letter:uppercase dark:bg-gray-800/60 dark:text-gray-300"
              >
                {dayLabel(ofDay[0].created_at, now)}
              </th>
            </tr>
            {ofDay.map((row) => {
              const { from, to } = place(row);
              return (
                <tr key={row.id} className="align-top">
                  <td className="whitespace-nowrap px-2 py-2 tabular-nums">{timeLabel(row.created_at)}</td>
                  <td className="px-2 py-2">
                    <Action row={row} />
                  </td>
                  <td className="px-2 py-2">
                    <Piece row={row} />
                  </td>
                  <td className="break-words px-2 py-2">{from}</td>
                  <td className="break-words px-2 py-2">{to}</td>
                  <td className="break-all px-2 py-2 text-gray-700 dark:text-gray-300">{row.actor}</td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>

      <ul aria-label="Movimientos" className="space-y-2 lg:hidden">
        {days.map(({ key, rows: ofDay }) => [
          <li key={key} role="presentation" className="pt-2 first:pt-0">
            <h3 className="text-xs font-semibold text-gray-600 first-letter:uppercase dark:text-gray-300">
              {dayLabel(ofDay[0].created_at, now)}
            </h3>
          </li>,
          ...ofDay.map((row) => {
            const { from, to } = place(row);
            return (
              <li
                key={row.id}
                className="space-y-1 rounded-lg border border-gray-200 p-3 text-sm text-gray-900 dark:border-gray-700 dark:text-white"
              >
                <div className="flex items-center justify-between gap-2">
                  <span>
                    <Action row={row} />
                  </span>
                  <span className="tabular-nums text-gray-600 dark:text-gray-400">{timeLabel(row.created_at)}</span>
                </div>
                <div>
                  <Piece row={row} />
                </div>
                {(from || to) && (
                  <div className="break-words text-gray-800 dark:text-gray-200">{[from, to].filter(Boolean).join(" → ")}</div>
                )}
                <div className="break-words text-gray-600 dark:text-gray-400">{row.actor}</div>
              </li>
            );
          }),
        ])}
      </ul>
    </>
  );
}

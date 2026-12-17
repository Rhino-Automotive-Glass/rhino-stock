import Link from "next/link";
import type { Hand } from "@/app/lib/movements/query";
import { sinceLabel } from "@/app/lib/movements/movements";
import { countPieces } from "@/app/lib/racks/stock";

/**
 * Who holds pieces right now. A hand that has held pieces for more than a day
 * turns red: they were picked up and never put down. Each card shows that person's movements.
 */
export function HandsNow({ hands, now }: { hands: Hand[]; now: Date }) {
  return (
    <section aria-labelledby="en-mano-ahora" className="space-y-2">
      <h3 id="en-mano-ahora" className="text-sm font-semibold text-gray-700 dark:text-gray-200">
        En mano ahora
      </h3>
      {hands.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">Nadie tiene piezas en mano.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {hands.map(({ email, pieces, since }) => {
            const { text, isLate } = sinceLabel(since, now);
            return (
              <li key={email} className="min-w-0">
                <Link
                  href={`/movimientos?persona=${encodeURIComponent(email)}`}
                  className={`block rounded-lg px-3 py-2 text-sm hover:shadow-sm ${
                    isLate
                      ? "border border-[#dc2626] bg-red-50 dark:bg-red-500/10"
                      : "border border-dashed border-amber-400 bg-amber-50/70 dark:border-amber-400/60 dark:bg-amber-400/10"
                  }`}
                >
                  <span className="block break-all font-semibold text-gray-900 dark:text-white">{email}</span>
                  <span className="block text-gray-700 dark:text-gray-200">{countPieces(pieces)}</span>
                  <span
                    className={`block text-xs ${isLate ? "font-semibold text-red-700 dark:text-red-300" : "text-gray-600 dark:text-gray-400"}`}
                  >
                    {text}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

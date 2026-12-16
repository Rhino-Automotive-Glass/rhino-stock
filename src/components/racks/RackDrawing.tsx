import { describeRack, matchesProduct, type RackStock } from "@/app/lib/racks/stock";

/** More than this and a rack would push the others away. The rest is a number. */
const MOST_PANES = 100;

interface Pane {
  key: string;
  kind: "qr" | "counted";
  etiquetado: string;
  /** First pane of a product, set a little apart from the one before. */
  starts: boolean;
}

function panesOf({ products }: RackStock) {
  const panes: Pane[] = [];
  let all = 0;
  for (const { etiquetado, withQr, counted } of products) {
    const kinds = [...Array<"qr">(withQr).fill("qr"), ...Array<"counted">(counted).fill("counted")];
    kinds.forEach((kind, index) => {
      if (panes.length < MOST_PANES) panes.push({ key: `${etiquetado}-${index}`, kind, etiquetado, starts: index === 0 });
    });
    all += kinds.length;
  }
  return { panes, hidden: all - panes.length };
}

/**
 * The rack as it is in the warehouse: a frame with shelves, and the glass
 * standing in it, one pane per piece. Panes with a QR are solid glass; the
 * ones from the manual count are only outlined. What is searched turns amber.
 */
export function RackDrawing({ name, stock, query }: { name: string; stock: RackStock; query: string }) {
  const { panes, hidden } = panesOf(stock);
  const isSearching = query.trim() !== "";

  return (
    <div
      role="img"
      aria-label={`${name}: ${describeRack(stock)}`}
      className="border-x-[3px] border-gray-300 dark:border-gray-600 px-1.5 pt-2"
    >
      <div className="rack-shelves flex flex-wrap items-end gap-x-[3px] gap-y-2 min-h-9 bg-origin-content">
        {panes.map(({ key, kind, etiquetado, starts }) => {
          const isFound = isSearching && matchesProduct(etiquetado, query);
          return (
            <span
              key={key}
              title={etiquetado}
              data-pane={kind}
              data-found={isFound || undefined}
              className={[
                "pane h-7 w-1.5 shrink-0 rounded-[2px] -skew-x-[8deg] motion-safe:transition-[opacity,background-color,border-color] motion-safe:duration-150",
                starts && key !== panes[0].key ? "ml-1.5" : "",
                kind === "qr" ? "pane-glass" : "pane-counted",
                isFound ? "pane-found" : isSearching ? "opacity-20" : "",
              ].join(" ")}
            />
          );
        })}
        {hidden > 0 && (
          <span className="ml-1.5 self-center text-xs font-semibold tabular-nums text-gray-500 dark:text-gray-400">
            +{hidden}
          </span>
        )}
      </div>
    </div>
  );
}

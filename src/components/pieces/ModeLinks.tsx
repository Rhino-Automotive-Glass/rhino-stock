import Link from "next/link";

export type Mode = "in" | "move" | "out";

const MODES: { mode: Mode; href: string; label: string }[] = [
  { mode: "in", href: "/racks", label: "Entrada" },
  { mode: "move", href: "/racks?modo=mover", label: "Mover" },
  { mode: "out", href: "/racks?modo=salida", label: "Salida" },
];

/**
 * Entrada, Mover and Salida across the whole width, with what the open one shows
 * in a panel below it: the open tab has no line under it, so it opens into the panel.
 * Links, not buttons: leaving a list that is not saved asks first, like any other link.
 */
export function ModeLinks({ mode, children }: { mode: Mode; children: React.ReactNode }) {
  const modes = MODES.map((link) => ({ ...link, isCurrent: link.mode === mode }));
  const current = modes.find(({ isCurrent }) => isCurrent)!.label;

  return (
    <div>
      <nav aria-label="Modo" className="flex">
        {modes.map(({ href, label, isCurrent }) => (
          <Link
            key={href}
            href={href}
            aria-current={isCurrent ? "page" : undefined}
            className={`min-w-0 flex-1 rounded-t-xl border border-t-2 px-2 py-3 text-center font-medium transition-colors sm:px-4 ${
              isCurrent
                ? "border-gray-200 border-t-blue-600 border-b-transparent text-blue-700 dark:border-gray-700 dark:border-t-blue-500 dark:border-b-transparent dark:text-blue-300"
                : "border-transparent border-b-gray-200 bg-gray-100/70 text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:border-b-gray-700 dark:bg-gray-800/50 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white"
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <section
        aria-label={current}
        className="rounded-b-xl border border-t-0 border-gray-200 px-4 py-6 sm:px-6 lg:px-8 dark:border-gray-700"
      >
        {children}
      </section>
    </div>
  );
}

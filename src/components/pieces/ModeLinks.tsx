export type Mode = "in" | "move" | "out";

const LABELS: Record<Mode, string> = { in: "Entrada", move: "Mover", out: "Salida" };

/** The actual task stays in one workspace; task links now live in PageShell on every page. */
export function ModeLinks({ mode, children }: { mode: Mode; children: React.ReactNode }) {
  return (
    <section aria-label={LABELS[mode]} className="min-w-0">
      {children}
    </section>
  );
}

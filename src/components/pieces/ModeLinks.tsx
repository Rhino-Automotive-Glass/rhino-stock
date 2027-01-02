type Mode = "in" | "move";

const LABELS: Record<Mode, string> = { in: "Entrada", move: "Mover" };

/** Named sections for rack-specific placement and in-hand work. */
export function ModeLinks({ mode, children }: { mode: Mode; children: React.ReactNode }) {
  return (
    <section aria-label={LABELS[mode]} className="min-w-0">
      {children}
    </section>
  );
}

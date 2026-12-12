import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, PageTitle } from "@/components/PageShell";
import { ScanIn } from "@/components/pieces/ScanIn";
import { ScanOut } from "@/components/pieces/ScanOut";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";
import { getPieceCounts } from "@/app/lib/pieces/counts";
import { normalizeRack } from "@/app/lib/pieces/labels";

export const metadata: Metadata = { title: "Escanear piezas - Rhino Stock" };

/** Links, not buttons: leaving a list that is not saved asks first, like any other link. */
function ModeLinks({ isOut }: { isOut: boolean }) {
  const modes = [
    { href: "/escanear", label: "Entrada", isCurrent: !isOut },
    { href: "/escanear?modo=salida", label: "Salida", isCurrent: isOut },
  ];
  return (
    <nav aria-label="Modo" className="mb-6 max-w-xl mx-auto flex border-b border-gray-200 dark:border-gray-700">
      {modes.map(({ href, label, isCurrent }) => (
        <Link
          key={href}
          href={href}
          aria-current={isCurrent ? "page" : undefined}
          className={`flex-1 px-4 py-3 -mb-px border-b-2 text-center font-medium transition-colors ${
            isCurrent
              ? "border-blue-600 text-blue-600 dark:text-blue-400"
              : "border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export default async function ScanPage({
  searchParams,
}: {
  searchParams: Promise<{ modo?: string | string[] }>;
}) {
  const isOut = (await searchParams).modo === "salida";
  const supabase = await createClient();
  const { userId, permissions } = await getCurrentUser(supabase);

  if (!userId || !permissions.canScan) {
    return (
      <PageShell permissions={permissions}>
        <PageTitle title="Escanear piezas">Tu cuenta no puede escanear piezas.</PageTitle>
      </PageShell>
    );
  }

  if (isOut) {
    return (
      <PageShell permissions={permissions}>
        <PageTitle title="Escanear piezas" />
        <ModeLinks isOut />
        <ScanOut userId={userId} />
      </PageShell>
    );
  }

  // Suggestions only: if one of these fails, the rack can still be typed.
  const [{ counts }, { data: typedRows }] = await Promise.all([
    getPieceCounts(supabase),
    supabase.from("product_stock").select("ubicacion"),
  ]);
  const racks = [...counts, ...(typedRows ?? [])]
    .map(({ ubicacion }) => normalizeRack(ubicacion ?? ""))
    .filter((rack) => rack !== null);

  return (
    <PageShell permissions={permissions}>
      <PageTitle title="Escanear piezas" />
      <ModeLinks isOut={false} />
      <ScanIn userId={userId} racks={[...new Set(racks)].sort((a, b) => a.localeCompare(b, "es", { numeric: true }))} />
    </PageShell>
  );
}

"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import type { StockPermissions } from "@/app/lib/auth/permissions";
import type { Mode } from "@/components/pieces/ModeLinks";

type Section = {
  href: string;
  label: string;
  icon: string;
  isAllowed: (permissions: StockPermissions) => boolean;
};

const GROUPS: { label: string; sections: Section[] }[] = [
  {
    label: "Almacén",
    sections: [
      { href: "/racks", label: "Racks", icon: "M4 4v16M20 4v16M4 8h16M4 13h16M4 18h16", isAllowed: ({ canScan, canManageRacks }) => canScan || canManageRacks },
      { href: "/etiquetas", label: "Etiquetas QR", icon: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2", isAllowed: ({ canPrint }) => canPrint },
      { href: "/lista-inventario", label: "Inventario", icon: "M4 6h16M4 10h16M4 14h16M4 18h16", isAllowed: ({ canView }) => canView },
    ],
  },
  {
    label: "Control",
    sections: [
      { href: "/productos", label: "Productos", icon: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9", isAllowed: ({ canManageProducts }) => canManageProducts },
      { href: "/movimientos", label: "Movimientos", icon: "M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3", isAllowed: ({ canView, canConfirm }) => canView && canConfirm },
    ],
  },
];

const activeClass = "bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-200";
const inactiveClass = "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700";
const linkClass = "min-h-11 rounded-lg font-medium transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";

/** Permission-aware destinations, grouped by job rather than by technical subsystem. */
export function MainNav({ permissions }: { permissions: StockPermissions }) {
  const pathname = usePathname();
  const groups = GROUPS.map(({ label, sections }) => ({ label, sections: sections.filter(({ isAllowed }) => isAllowed(permissions)) })).filter(({ sections }) => sections.length > 0);
  if (!groups.length) return null;
  return (
    <nav aria-label="Principal" className="flex gap-1 max-[359px]:gap-0 xl:flex-col xl:gap-5">
      {groups.map(({ label, sections }) => (
        <div key={label} className="contents xl:block xl:space-y-1">
          <p className="hidden px-3 pb-1 text-xs font-semibold text-gray-500 dark:text-gray-400 xl:block">{label}</p>
          {sections.map(({ href, label, icon }) => {
            const isCurrent = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link key={href} href={href} aria-current={isCurrent ? "page" : undefined}
                className={`${linkClass} flex flex-auto flex-col items-center justify-center gap-1 px-1 py-2 text-center text-xs leading-tight max-[359px]:px-0.5 xl:flex-row xl:justify-start xl:gap-3 xl:px-3 xl:text-left xl:text-sm ${isCurrent ? activeClass : inactiveClass}`}>
                <SectionIcon path={icon} />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

const OPERATIONS: { mode: Mode; href: string; label: string; icon: string }[] = [
  { mode: "in", href: "/racks", label: "Entrada", icon: "M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5" },
  { mode: "move", href: "/racks?modo=mover", label: "Mover", icon: "M3 8h18m-4-4 4 4-4 4M21 16H3m4-4-4 4 4 4" },
  { mode: "out", href: "/racks?modo=salida", label: "Salida", icon: "M12 15V3m-4 4 4-4 4 4M4 15v5h16v-5" },
];

/** Direct, real links preserve the scan queue's existing leave-page warning. */
export function OperationNav({ mode }: { mode?: Mode }) {
  return (
    <nav aria-label="Modo" className="mb-2 border-b border-gray-200 pb-2 xl:mb-5 xl:pb-4 dark:border-gray-700">
      <p className="hidden px-3 pb-2 text-xs font-semibold text-gray-500 dark:text-gray-400 xl:block">Operaciones</p>
      <div className="grid grid-cols-3 gap-1 xl:grid-cols-1">
        {OPERATIONS.map(({ href, label, icon, mode: id }) => (
          <Link key={id} href={href} aria-current={mode === id ? "page" : undefined}
            className={`${linkClass} flex min-w-0 items-center justify-center gap-2 px-2 py-2 text-sm xl:justify-start xl:px-3 ${mode === id ? activeClass : inactiveClass}`}>
            <SectionIcon path={icon} />{label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** Inline pending feedback without a layout shift. */
function SectionIcon({ path }: { path: string }) {
  const { pending } = useLinkStatus();
  return (
    <svg className={`h-5 w-5 flex-none ${pending ? "motion-safe:animate-pulse opacity-60" : ""}`}
      fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d={path} />
    </svg>
  );
}

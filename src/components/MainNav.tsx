"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import type { StockPermissions } from "@/app/lib/auth/permissions";

const SECTIONS: {
  href: string;
  label: string;
  /** One path of a 24 x 24 outline icon. */
  icon: string;
  isAllowed: (permissions: StockPermissions) => boolean;
}[] = [
  {
    href: "/racks",
    label: "Racks",
    icon: "M4 4v16M20 4v16M4 8h16M4 13h16M4 18h16",
    isAllowed: ({ canScan, canManageRacks }) => canScan || canManageRacks,
  },
  {
    href: "/etiquetas",
    label: "Etiquetas QR",
    icon: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2",
    isAllowed: ({ canPrint }) => canPrint,
  },
  {
    href: "/lista-inventario",
    label: "Inventario",
    icon: "M4 6h16M4 10h16M4 14h16M4 18h16",
    isAllowed: ({ canView }) => canView,
  },
  {
    href: "/productos",
    label: "Productos",
    icon: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
    isAllowed: ({ canManageProducts }) => canManageProducts,
  },
  {
    href: "/movimientos",
    label: "Movimientos",
    icon: "M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3",
    isAllowed: ({ canView, canConfirm }) => canView && canConfirm,
  },
];

const isCurrentSection = (href: string, pathname: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

/** The sections of the app this person can use, below the header of every page. */
export function MainNav({ permissions }: { permissions: StockPermissions }) {
  const pathname = usePathname();
  const sections = SECTIONS.filter(({ isAllowed }) => isAllowed(permissions));
  if (sections.length === 0) return null;

  return (
    <nav aria-label="Principal" className="border-b border-gray-200 dark:border-gray-700 print:hidden">
      <div className="max-w-[1600px] mx-auto px-2 sm:px-6 lg:px-8 py-2 flex sm:gap-1">
        {sections.map(({ href, label, icon }) => {
          const isCurrent = isCurrentSection(href, pathname);
          return (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent ? "page" : undefined}
              className={`flex-auto min-h-11 px-1 py-1.5 flex flex-col items-center justify-center gap-1 rounded-lg text-center text-xs font-medium whitespace-nowrap transition-colors max-[359px]:px-0.5 max-[359px]:whitespace-normal md:flex-none md:flex-row md:gap-2 md:px-4 md:text-sm ${
                isCurrent
                  ? "bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-200"
                  : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
              }`}
            >
              <SectionIcon path={icon} />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** Fades while its page loads, so a tap on a slow connection shows it was received. */
function SectionIcon({ path }: { path: string }) {
  const { pending } = useLinkStatus();
  return (
    <svg
      className={`w-5 h-5 flex-none ${pending ? "animate-pulse" : ""}`}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={path} />
    </svg>
  );
}

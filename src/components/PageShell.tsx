import { Suspense } from "react";
import Link from "next/link";
import { InHandLink } from "@/components/InHandLink";
import { MainNav } from "@/components/MainNav";
import { UserMenu } from "@/components/UserMenu";
import type { StockPermissions } from "@/app/lib/auth/permissions";

const formatRole = (roleName: string) =>
  roleName
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

/**
 * Header, sections, main area and footer from DESIGN-GUIDELINES.md. On paper only the main
 * area is left, without its margins: the label sheet decides the page.
 */
export function PageShell({
  permissions,
  welcome,
  children,
}: {
  permissions: StockPermissions;
  /** Shows who is signed in, between the header and the sections. */
  welcome?: { email: string; roleName: string };
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background flex flex-col print:block print:min-h-0 print:bg-transparent">
      <header className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 print:hidden">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center">
              <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
                />
              </svg>
            </div>
            <div>
              <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Rhino Stock</h1>
              <p className="text-xs text-gray-500 dark:text-gray-400">Sistema de Inventario</p>
            </div>
          </Link>
          <div className="flex items-center gap-3">
            {permissions.canScan && (
              <Suspense fallback={null}>
                <InHandLink />
              </Suspense>
            )}
            <UserMenu />
          </div>
        </div>
      </header>

      {welcome && (
        <div className="bg-blue-50 dark:bg-blue-900/20 border-b border-blue-200 dark:border-blue-800 print:hidden">
          <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3">
            <p className="text-sm text-blue-900 dark:text-blue-100">
              Bienvenido <span className="font-semibold">{welcome.email}</span> -{" "}
              <span className="font-medium">{formatRole(welcome.roleName)}</span>
            </p>
          </div>
        </div>
      )}

      <MainNav permissions={permissions} />

      <main className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-8 print:max-w-none print:p-0">
        {children}
      </main>

      <footer className="border-t border-gray-200 dark:border-gray-700 mt-auto print:hidden">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <p className="text-center text-sm text-gray-500 dark:text-gray-400">Rhino Stock - Gestion de Inventario</p>
        </div>
      </footer>
    </div>
  );
}

export function PageTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6">
      <h2 className="text-2xl font-semibold text-gray-900 dark:text-white">{title}</h2>
      {children && <p className="mt-1 text-gray-600 dark:text-gray-400">{children}</p>}
    </div>
  );
}

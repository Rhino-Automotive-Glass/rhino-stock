import { Suspense } from "react";
import Link from "next/link";
import { InHandLink } from "@/components/InHandLink";
import { MainNav } from "@/components/MainNav";
import { UserMenu } from "@/components/UserMenu";
import { BrandMark } from "@/components/BrandMark";
import type { StockPermissions } from "@/app/lib/auth/permissions";
import { roleLabel, type RoleState } from "@/app/lib/auth/role";
import { branding } from "@/app/lib/deployment";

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
  welcome?: { email: string; role: RoleState };
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background flex flex-col print:block print:min-h-0 print:bg-transparent">
      <header className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 print:hidden">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-3">
            <BrandMark />
            <div>
              <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{branding.productName}</h1>
              <p className="text-xs text-gray-500 dark:text-gray-400">Sistema de Inventario</p>
            </div>
          </Link>
          <div className="flex items-center gap-3">
            {permissions.canScan && (
              <Suspense fallback={null}>
                <InHandLink canView={permissions.canView} />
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
              <span className="font-medium">{roleLabel(welcome.role)}</span>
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
          <p className="text-center text-sm text-gray-500 dark:text-gray-400">{branding.productName} - Gestion de Inventario</p>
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

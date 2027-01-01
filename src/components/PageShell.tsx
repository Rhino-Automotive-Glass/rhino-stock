import { Suspense } from "react";
import Link from "next/link";
import { InHandLink } from "@/components/InHandLink";
import { MainNav, OperationNav } from "@/components/MainNav";
import { UserMenu } from "@/components/UserMenu";
import { BrandMark } from "@/components/BrandMark";
import type { StockPermissions } from "@/app/lib/auth/permissions";
import type { Mode } from "@/components/pieces/ModeLinks";
import { roleLabel, type RoleState } from "@/app/lib/auth/role";
import { branding } from "@/app/lib/deployment";

/** Wide workspaces use a sidebar; phones keep the same destinations and task links above content.
 * Keep this shell outside the inventory guard and entirely off printed labels. */
export function PageShell({
  permissions,
  welcome,
  operationMode,
  children,
}: {
  permissions: StockPermissions;
  welcome?: { email: string; role: RoleState };
  operationMode?: Mode;
  children: React.ReactNode;
}) {
  const hasNavigation = permissions.canScan || permissions.canManageRacks || permissions.canPrint || permissions.canView || permissions.canManageProducts;
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-background flex flex-col print:block print:min-h-0 print:bg-transparent">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3 focus:text-blue-700 print:hidden">Ir al contenido</a>
      <header className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 print:hidden">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-2">
          <Link href="/" className="flex min-w-0 items-center gap-2 sm:gap-3">
            <span className="shrink-0"><BrandMark /></span>
            <h1 className="min-w-0 truncate text-base font-semibold text-gray-900 sm:text-xl dark:text-white">{branding.productName}</h1>
          </Link>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {permissions.canScan && (
              <Suspense fallback={null}>
                <InHandLink canView={permissions.canView} />
              </Suspense>
            )}
            <UserMenu />
          </div>
        </div>
      </header>

      <div className={`w-full max-w-[1600px] mx-auto flex flex-1 flex-col print:block print:max-w-none ${hasNavigation ? "xl:grid xl:grid-cols-[14rem_minmax(0,1fr)]" : ""}`}>
        {hasNavigation && (
          <aside className="min-w-0 border-b border-gray-200 bg-white px-3 py-2 sm:px-6 xl:border-b-0 xl:border-r xl:px-4 xl:py-6 dark:border-gray-700 dark:bg-gray-800 print:hidden">
            <div className="xl:sticky xl:top-6">
              {permissions.canScan && <OperationNav mode={operationMode} />}
              <MainNav permissions={permissions} />
            </div>
          </aside>
        )}
        <main id="main-content" tabIndex={-1} className="w-full min-w-0 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 print:max-w-none print:p-0">
          {welcome && (
            <p className="mb-4 break-words text-xs text-gray-500 dark:text-gray-400 print:hidden">
              Bienvenido <span className="font-medium text-gray-700 dark:text-gray-200">{welcome.email}</span>
              {" · "}{roleLabel(welcome.role)}
            </p>
          )}
          {children}
        </main>
      </div>

      <footer className="border-t border-gray-200 dark:border-gray-700 mt-auto print:hidden">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3">
          <p className="text-center text-xs text-gray-500 dark:text-gray-400">{branding.productName}</p>
        </div>
      </footer>
    </div>
  );
}

export function PageTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6">
      <h2 className="text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">{title}</h2>
      {children && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-gray-600 dark:text-gray-400">{children}</p>}
    </div>
  );
}

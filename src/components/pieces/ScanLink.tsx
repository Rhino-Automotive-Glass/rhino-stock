import Link from "next/link";
import type { StockPermissions } from "@/app/lib/auth/permissions";

/** The next step for a label: scan it into a rack. Only for people who can. */
export function ScanLink({
  permissions,
  isPrimary = false,
}: {
  permissions: StockPermissions;
  isPrimary?: boolean;
}) {
  if (!permissions.canScan) return null;
  return (
    <Link
      href="/escanear"
      className={`btn btn-md ${
        isPrimary ? "btn-primary" : "border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
      }`}
    >
      Escanear piezas
    </Link>
  );
}

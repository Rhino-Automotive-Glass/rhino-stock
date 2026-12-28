import { PageShell, PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { getCurrentUser } from "@/app/lib/auth/user";
import { getProductAccess } from "@/app/lib/products/access";
import { refusal } from "@/app/lib/products/errors";
import { createClient } from "@/app/lib/supabase/server";
import type { ProductLimits } from "@/types/products";
import { DeniedImport } from "./DeniedImport";

/**
 * A page of Productos, only for who may administer them in an installation
 * that has its own (the database says so, never this app's settings). For
 * anybody else, only the reason.
 *
 * It waits for `children`: catalog data must not be streamed in a Suspense
 * boundary. When React gets there first, the streamed copy stays hidden in the
 * page, also after the catalog is taken away.
 */
export async function ProductsPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: (session: {
    supabase: Awaited<ReturnType<typeof createClient>>;
    userId: string;
    limits: ProductLimits;
  }) => React.ReactNode | Promise<React.ReactNode>;
}) {
  const supabase = await createClient();
  const [{ userId, email, role, permissions }, access] = await Promise.all([
    getCurrentUser(supabase),
    getProductAccess(supabase),
  ]);
  const shell = { permissions, welcome: { email, role } };

  if (!userId || access.status !== "ready" || !permissions.canManageProducts) {
    // Allowed by one and not by the other: one of the two could not be read.
    const isUnknown = access.status === "ready" || access.status === "unavailable";
    return (
      <PageShell {...shell}>
        {isUnknown ? (
          <>
            <PageTitle title={title} />
            <ErrorMessage>No se pudo comprobar tu permiso. Recarga la página para intentar de nuevo.</ErrorMessage>
          </>
        ) : (
          <>
            <PageTitle title={title}>
              {refusal(access.status === "permission" ? "forbidden" : access.status).body.error}
            </PageTitle>
            {userId && <DeniedImport userId={userId} />}
          </>
        )}
      </PageShell>
    );
  }

  return (
    <PageShell {...shell}>
      <PageTitle title={title}>{intro}</PageTitle>
      {await children({ supabase, userId, limits: access.limits })}
    </PageShell>
  );
}

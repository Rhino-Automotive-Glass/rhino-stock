import { redirect } from "next/navigation";
import { createClient } from "@/app/lib/supabase/server";
import { getCurrentUser } from "@/app/lib/auth/user";

/**
 * Registrar is part of Racks now. The home page, old bookmarks and links
 * (?rack=A14, ?modo=salida) land there; who cannot use racks lands on Inventario.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ modo?: string | string[]; rack?: string | string[] }>;
}) {
  const { modo, rack } = await searchParams;
  const { permissions } = await getCurrentUser(await createClient());
  if (!permissions.canScan && !permissions.canManageRacks) redirect("/lista-inventario");

  const kept = new URLSearchParams();
  if (typeof rack === "string") kept.set("rack", rack);
  if (modo === "salida") kept.set("modo", "salida");
  redirect(kept.size > 0 ? `/racks?${kept}` : "/racks");
}

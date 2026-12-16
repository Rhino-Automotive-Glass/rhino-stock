import { redirect } from "next/navigation";

// Escanear became Registrar, which is part of Racks now. Old bookmarks and links still arrive.
export default async function OldScanPage({ searchParams }: { searchParams: Promise<{ modo?: string | string[] }> }) {
  redirect((await searchParams).modo === "salida" ? "/racks?modo=salida" : "/racks");
}

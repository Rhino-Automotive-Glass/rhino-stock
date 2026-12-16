import { redirect } from "next/navigation";

// Escanear is part of Registrar now. Old bookmarks and links still arrive.
export default async function OldScanPage({ searchParams }: { searchParams: Promise<{ modo?: string | string[] }> }) {
  redirect((await searchParams).modo === "salida" ? "/?modo=salida" : "/");
}

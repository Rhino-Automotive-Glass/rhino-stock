import Link from "next/link";
import { createClient } from "@/app/lib/supabase/server";

/**
 * "En mano: N" in the header, on every page, while the person signed in holds
 * pieces: a reminder to put them down, and the way back to Mover.
 */
export async function InHandLink({ canView }: { canView: boolean }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return null;

  const { count, error } = canView
    ? await supabase
        .from("stock_pieces")
        .select("id", { count: "exact", head: true })
        .eq("status", "in_hand")
        .eq("holder", user.email)
    : await supabase.rpc("stock_own_hand", undefined, { count: "exact", head: true });
  if (error || !count) return null;

  return (
    <Link
      href="/racks?modo=mover"
      className="flex min-h-11 items-center gap-1.5 rounded-lg border-2 border-dashed border-amber-400 bg-amber-50 px-2.5 py-1 text-sm font-semibold whitespace-nowrap text-amber-900 hover:bg-amber-100 sm:px-3 dark:border-amber-400/60 dark:bg-amber-400/10 dark:text-amber-200 dark:hover:bg-amber-400/20"
    >
      {/* On a phone the header has room for the mark and the number only. */}
      <svg className="h-4 w-4 sm:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
      </svg>
      <span className="sr-only sm:not-sr-only">En mano: </span>
      {count}
    </Link>
  );
}

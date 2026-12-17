import Link from "next/link";
import { createClient } from "@/app/lib/supabase/server";

/**
 * "En mano: N" in the header, on every page, while the person signed in holds
 * pieces: a reminder to put them down, and the way back to Mover.
 */
export async function InHandLink() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return null;

  const { count, error } = await supabase
    .from("stock_pieces")
    .select("id", { count: "exact", head: true })
    .eq("status", "in_hand")
    .eq("holder", user.email);
  if (error || !count) return null;

  return (
    <Link
      href="/racks?modo=mover"
      className="rounded-full border-2 border-dashed border-amber-400 bg-amber-50 px-3 py-1 text-sm font-semibold whitespace-nowrap text-amber-900 hover:bg-amber-100 dark:border-amber-400/60 dark:bg-amber-400/10 dark:text-amber-200 dark:hover:bg-amber-400/20"
    >
      En mano: {count}
    </Link>
  );
}

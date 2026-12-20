import type { InventoryItem } from '@/types/inventory'
import type { createClient } from '@/app/lib/supabase/server'
import { allPages } from '@/app/lib/supabase/pages'

export async function loadManualCounts(supabase: Awaited<ReturnType<typeof createClient>>) {
  const result = await allPages<InventoryItem>((last, _, size) => {
    const query = supabase.rpc('stock_manual_counts').order('id').limit(size)
    return last ? query.gt('id', last.id) : query
  })
  result.data?.sort((a, b) => b.created_at.localeCompare(a.created_at))
  return result
}

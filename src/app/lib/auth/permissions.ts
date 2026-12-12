import type { createClient } from '@/app/lib/supabase/server'

export interface StockPermissions {
  /** Register a new row (stock.create). */
  canCreate: boolean
  /** Change label, location or a count (stock.adjust_inventory). Confirmed rows also need canConfirm. */
  canAdjust: boolean
  /** Confirm a row, which also means seeing both counts (stock.approve). */
  canConfirm: boolean
  /** Delete a row (stock.delete). */
  canDelete: boolean
}

export const NO_STOCK_PERMISSIONS: StockPermissions = {
  canCreate: false,
  canAdjust: false,
  canConfirm: false,
  canDelete: false,
}

// Role grants and per-user overrides are managed in Rhino Access. The database
// returns the result of both, with a per-user denial winning. Any failure means
// no permissions.
export async function getStockPermissions(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<StockPermissions> {
  const { data, error } = await supabase.rpc('get_my_permissions')

  if (error || !data) {
    console.error('Error reading stock permissions:', error)
    return NO_STOCK_PERMISSIONS
  }

  const actions = new Set(
    (data as { app: string; action: string; resource: string | null }[])
      .filter(({ app, resource }) => app === 'stock' && resource === 'inventory')
      .map(({ action }) => action)
  )

  return {
    canCreate: actions.has('create'),
    canAdjust: actions.has('adjust_inventory'),
    canConfirm: actions.has('approve'),
    canDelete: actions.has('delete'),
  }
}

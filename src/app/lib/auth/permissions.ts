import type { createClient } from '@/app/lib/supabase/server'
import { getProductAccess } from '@/app/lib/products/access'

export interface StockPermissions {
  /** Register a new row (stock.create). */
  canCreate: boolean
  /** Change label, location or a count (stock.adjust_inventory). Confirmed rows also need canConfirm. */
  canAdjust: boolean
  /** Confirm a row, which also means seeing both counts (stock.approve). */
  canConfirm: boolean
  /** Delete a row (stock.delete). */
  canDelete: boolean
  /** Print, reprint and cancel QR labels (stock.print.labels). */
  canPrint: boolean
  /** Scan pieces into racks and out of stock (stock.scan.inventory). */
  canScan: boolean
  /** Add, change and delete areas and racks (stock.manage.racks). */
  canManageRacks: boolean
  /**
   * Create, edit, activate and deactivate products (stock.manage.products),
   * where the database says that this installation administers its own. Gives
   * no other right.
   */
  canManageProducts: boolean
}

export const NO_STOCK_PERMISSIONS: StockPermissions = {
  canCreate: false,
  canAdjust: false,
  canConfirm: false,
  canDelete: false,
  canPrint: false,
  canScan: false,
  canManageRacks: false,
  canManageProducts: false,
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

  const granted = new Set(
    (data as { app: string; action: string; resource: string | null }[])
      .filter(({ app }) => app === 'stock')
      .map(({ action, resource }) => `${action}.${resource}`)
  )

  return {
    canCreate: granted.has('create.inventory'),
    canAdjust: granted.has('adjust_inventory.inventory'),
    canConfirm: granted.has('approve.inventory'),
    canDelete: granted.has('delete.inventory'),
    canPrint: granted.has('print.labels'),
    canScan: granted.has('scan.inventory'),
    canManageRacks: granted.has('manage.racks'),
    // Asked only of who has the permission. Whatever goes wrong there closes
    // this section and leaves the others as they are.
    canManageProducts:
      granted.has('manage.products') && (await getProductAccess(supabase)).status === 'ready',
  }
}

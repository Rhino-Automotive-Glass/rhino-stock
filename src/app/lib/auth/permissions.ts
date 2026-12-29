import type { createClient } from '@/app/lib/supabase/server'
import { readStockGrants } from '@/app/lib/auth/inventory-access'
import { getProductAccess } from '@/app/lib/products/access'

export interface StockPermissions {
  /**
   * See the inventory: pieces, where they are, their history, totals, manual
   * counts (stock.view.inventory, and a role in Access). No other permission
   * gives it: each action below works without it, by number.
   */
  canView: boolean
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
  canView: false,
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
// returns the result of both, with a per-user denial winning. Null when it could
// not be read: nothing is allowed then, but it is not a refusal either.
export async function getStockPermissions(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<StockPermissions | null> {
  const [permissions, level] = await Promise.all([
    supabase.rpc('get_my_permissions'),
    supabase.rpc('current_user_hierarchy_level'),
  ])
  const grants = readStockGrants(permissions, level)
  if (!grants) {
    console.error('Error reading stock permissions:', permissions.error ?? level.error ?? 'unexpected answer')
    return null
  }
  const { granted, canView } = grants

  return {
    canView,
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

// Who may see the inventory, as this app reads it from the database. The same
// rule is in the read policies (20261228000002_stock_inventory_view_permission.sql):
// a role in Access, and stock.view.inventory after individual denials. The
// database decides; this only keeps the screens from promising something else.

interface Lookup {
  data: unknown
  error: { code?: string } | null
}

/** Access's level of the lowest role; without a role it is 0. */
const LOWEST_ROLE = 10

/**
 * The Stock permissions of `get_my_permissions()`, as "action.resource", and
 * whether the inventory may be seen, which also needs a role
 * (`current_user_hierarchy_level()`). Null when either answer failed or is not
 * understood: then nobody knows, and nothing is allowed.
 */
export function readStockGrants(
  permissions: Lookup,
  level: Lookup
): { granted: ReadonlySet<string>; canView: boolean } | null {
  if (permissions.error || level.error) return null
  if (!Array.isArray(permissions.data) || !Number.isInteger(level.data)) return null

  const granted = new Set(
    (permissions.data as { app: string; action: string; resource: string | null }[])
      .filter(({ app }) => app === 'stock')
      .map(({ action, resource }) => `${action}.${resource}`)
  )
  return { granted, canView: granted.has('view.inventory') && (level.data as number) >= LOWEST_ROLE }
}

/**
 * What a page with inventory was made for. The browser compares it with what
 * `/api/access` answers later (InventoryGuard): `can_confirm` too, because it
 * decides whose counts are on the page.
 */
export interface InventoryAccess {
  actor_id: string | null
  can_view: boolean
  can_confirm: boolean
}

export const inventoryAccess = ({
  userId,
  permissions,
}: {
  userId: string | null
  permissions: { canView: boolean; canConfirm: boolean }
}): InventoryAccess => ({ actor_id: userId, can_view: permissions.canView, can_confirm: permissions.canConfirm })

export const isSameAccess = (a: InventoryAccess, b: InventoryAccess) =>
  a.actor_id === b.actor_id && a.can_view === b.can_view && a.can_confirm === b.can_confirm

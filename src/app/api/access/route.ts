import { inventoryAccess } from '@/app/lib/auth/inventory-access'
import { getCurrentUser } from '@/app/lib/auth/user'
import { privateJson, unauthorized, unchecked } from '@/app/lib/inventory/responses'
import { createClient } from '@/app/lib/supabase/server'

/**
 * Whose session this is and whether it may see the inventory now, for a page
 * that is already open to compare with what it was made for (InventoryGuard).
 */
export async function GET() {
  try {
    const user = await getCurrentUser(await createClient())
    if (!user.userId) return unauthorized()
    if (!user.isChecked) return unchecked()
    return privateJson(inventoryAccess(user))
  } catch (error) {
    console.error('Error checking the access:', error)
    return unchecked()
  }
}

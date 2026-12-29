import { createClient } from '@/app/lib/supabase/server'
import {
  getStockPermissions,
  NO_STOCK_PERMISSIONS,
  type StockPermissions,
} from '@/app/lib/auth/permissions'
import { roleFromLookup, SIGNED_OUT, type RoleState } from '@/app/lib/auth/role'

interface CurrentUser {
  email: string
  userId: string | null
  /**
   * For display only. What the user may do is in `permissions`, and the
   * database enforces it again. A user without a role is `none`, never a
   * viewer; a failed lookup is `unavailable`.
   */
  role: RoleState
  permissions: StockPermissions
  /** False when the permissions could not be read: all closed, and nobody refused anything. */
  isChecked: boolean
}

export async function getCurrentUser(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<CurrentUser> {
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { email: 'Unknown', userId: null, role: SIGNED_OUT, permissions: NO_STOCK_PERMISSIONS, isChecked: true }
  }

  const [roleLookup, permissions] = await Promise.all([
    // user_roles.role_id -> roles table (managed by rhino-access). At most one
    // row per user: none means no role, not an error.
    supabase
      .from('user_roles')
      .select('roles(name)')
      .eq('user_id', user.id)
      .maybeSingle(),
    getStockPermissions(supabase),
  ])
  if (roleLookup.error) console.error('Error reading the role:', roleLookup.error.code)

  return {
    email: user.email || 'Unknown',
    userId: user.id,
    role: roleFromLookup(roleLookup),
    permissions: permissions ?? NO_STOCK_PERMISSIONS,
    isChecked: permissions !== null,
  }
}

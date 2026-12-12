import { createClient } from '@/app/lib/supabase/server'
import {
  getStockPermissions,
  NO_STOCK_PERMISSIONS,
  type StockPermissions,
} from '@/app/lib/auth/permissions'

interface CurrentUser {
  email: string
  userId: string | null
  /** For display only. What the user may do is in `permissions`. */
  roleName: string
  permissions: StockPermissions
}

export async function getCurrentUser(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<CurrentUser> {
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { email: 'Unknown', userId: null, roleName: 'viewer', permissions: NO_STOCK_PERMISSIONS }
  }

  const [{ data: roleData }, permissions] = await Promise.all([
    // user_roles.role_id -> roles table (managed by rhino-access)
    supabase
      .from('user_roles')
      .select('roles(name)')
      .eq('user_id', user.id)
      .single(),
    getStockPermissions(supabase),
  ])

  const role = roleData?.roles as unknown as { name: string } | null

  return {
    email: user.email || 'Unknown',
    userId: user.id,
    roleName: role?.name ?? 'viewer',
    permissions,
  }
}

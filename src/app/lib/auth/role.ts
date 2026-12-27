// The role shown in the welcome line. For display only: what a person may do
// comes from their permissions (permissions.ts), and the database enforces it
// again. Four states, never merged: a person without a role in Access is not
// a viewer, and a failed lookup is not "no role".

export type RoleState =
  /** Signed in, with this role in Access (`roles.name`). */
  | { status: 'role'; name: string }
  /** Signed in, without a role: Access gives level 0 and no role grants. */
  | { status: 'none' }
  /** Signed in, but the role could not be read. */
  | { status: 'unavailable' }
  /** No session. */
  | { status: 'signed-out' }

export const SIGNED_OUT: RoleState = { status: 'signed-out' }

/**
 * The role from `user_roles.select('roles(name)').eq('user_id', id).maybeSingle()`.
 * A user has at most one row (user_roles.user_id is unique); no row and no
 * error means no role.
 */
export function roleFromLookup(result: { data: unknown; error: unknown }): RoleState {
  if (result.error) return { status: 'unavailable' }
  if (result.data === null || result.data === undefined) return { status: 'none' }
  const roles = (result.data as { roles?: unknown }).roles
  // PostgREST gives the referenced row as an object (or a one-row list).
  const role = Array.isArray(roles) ? (roles.length === 1 ? roles[0] : null) : roles
  const name = (role as { name?: unknown } | null | undefined)?.name
  // A row whose role cannot be read: we know there is one, not which.
  return typeof name === 'string' && name.trim() !== '' ? { status: 'role', name } : { status: 'unavailable' }
}

/** "super_admin" -> "Super Admin". */
const formatRoleName = (name: string) =>
  name
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')

/** What the welcome line says. */
export function roleLabel(role: RoleState): string {
  switch (role.status) {
    case 'role':
      return formatRoleName(role.name)
    case 'none':
      return 'Sin rol asignado'
    case 'unavailable':
      return 'Rol no disponible'
    case 'signed-out':
      return 'Sin sesión'
  }
}

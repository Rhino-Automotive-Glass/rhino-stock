// Signed-in requests and direct SQL for the API and browser tests. Local only:
// the addresses come from the local project's status and must be 127.0.0.1,
// and the password exists only in the test fixtures.
import { createServerClient } from '@supabase/ssr'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui/server'
import { execFileSync } from 'node:child_process'

export const APP = 'http://localhost:3100'
// STOCK_STACK_DIR: another local test project (tests/standalone/env.sh sets it
// to a Phase 1B customer environment). Default: the Rhino replay, tests/stack.
const STACK = process.env.STOCK_STACK_DIR ?? 'tests/stack'
if (!['tests/stack', 'tests/standalone/legacy', 'tests/standalone/customer-a', 'tests/standalone/customer-b'].includes(STACK)) {
  throw new Error(`Unknown test stack ${STACK}`)
}
let status: string | undefined
/** A value of the local project's `supabase status`; only ever a local address. */
function local(name: 'API_URL' | 'DB_URL' | 'ANON_KEY') {
  status ??= execFileSync('supabase', ['status', '-o', 'env'], {
    cwd: STACK, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  })
  const value = status.match(new RegExp(`^${name}="(.*)"$`, 'm'))![1]
  if (name !== 'ANON_KEY' && !/^(http|postgresql):\/\/([^@/]*@)?127\.0\.0\.1:\d+(\/|$)/.test(value)) {
    throw new Error(`Refusing ${name}: not a local address`)
  }
  return value
}

export const PRODUCT = { id: '10000000-0000-4000-8000-000000000001', code: 'RQ00003GT' }
export const ARCHIVED_PRODUCT_ID = '10000000-0000-4000-8000-000000000002'
/** A second active product, to correct a label to. */
export const OTHER_PRODUCT = { id: '10000000-0000-4000-8000-000000000003', code: 'RS00170GT' }

export type Role =
  | 'super_admin' | 'admin' | 'editor' | 'quality_assurance' | 'approver' | 'viewer' | 'norole'

// IDs from tests/db/seed.sql, bound to work that can outlive a login.
export const actorId = (role: 'editor' | 'admin' | 'super_admin' = 'editor') =>
  '00000000-0000-4000-8000-00000000000' + { super_admin: 1, admin: 2, editor: 3 }[role]

const getAnonKey = () => local('ANON_KEY')

/** Runs SQL on the local test database and returns the unaligned output. */
export const sql = (query: string) =>
  execFileSync('psql', [local('DB_URL'), '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8' }).trim()

/** The session cookies the app itself would set after signing in. */
export async function signInCookies(role: Role): Promise<{ name: string; value: string }[]> {
  const jar = new Map<string, string>()
  const supabase = createServerClient(local('API_URL'), getAnonKey(), {
    cookieOptions: getAuthCookieOptions('localhost:3100'),
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  })
  const { error } = await supabase.auth.signInWithPassword({
    email: `${role}@example.test`, password: 'local-only-pw',
  })
  if (error) throw error
  // The cookies are written by an auth listener, right after sign-in resolves.
  await new Promise((resolve) => setTimeout(resolve, 50))
  return [...jar].map(([name, value]) => ({ name, value }))
}

/** A fetch that is signed in as the given role. */
export async function signIn(role: Role) {
  const cookie = (await signInCookies(role))
    .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)
    .join('; ')
  return (path: string, init: RequestInit = {}) =>
    fetch(APP + path, {
      redirect: 'manual',
      ...init,
      headers: { cookie, 'content-type': 'application/json' },
    })
}

export const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

/** Prints labels straight in the database, as the given role. */
export function printLabels(quantity: number, role: Role = 'editor'): number[] {
  return asRole(role, `SELECT id FROM public.print_stock_labels('${PRODUCT.id}', ${quantity}, gen_random_uuid())`)
    .split('\n').map(Number)
}

/** Runs one of the stock functions as the given role, without going through the app. */
export function asRole(role: Role, query: string) {
  const claims = `SELECT set_config('request.jwt.claims', json_build_object('sub', id, 'email', email, 'role', 'authenticated')::text, false) FROM auth.users WHERE email = '${role}@example.test'`
  return sql(`${claims}; SET ROLE authenticated; ${query}`).split('\n').slice(1).join('\n')
}

/** No pieces, and the racks every test starts with: A14 and "A 14" in area A, B35 and "B 35" in B. */
export const resetRacks = () =>
  sql(`TRUNCATE public.stock_pieces, public.stock_piece_events, public.stock_racks, public.stock_areas;
       INSERT INTO public.stock_areas (name) VALUES ('A'), ('B');
       INSERT INTO public.stock_racks (name, area_id)
       SELECT rack, id FROM public.stock_areas, unnest(ARRAY[name || '14', name || ' 14', name || '35', name || ' 35']) rack
       WHERE rack IN ('A14', 'A 14', 'B35', 'B 35');
       UPDATE public.product_stock SET ubicacion = 'b35', unidades = 5, unidades_2 = NULL`)

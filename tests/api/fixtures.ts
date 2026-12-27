// DESTRUCTIVE test fixtures: raw SQL as the database owner, labels printed
// straight in the database, racks reset with TRUNCATE. Only for this
// repository's own disposable stacks, which their loaders rebuild
// (tests/db/run.sh --load, tests/standalone/env.sh load). Importing this file
// for a pre-provisioned target (STOCK_TEST_TARGET) fails before anything runs:
// an integrated customer database is never truncated or rewritten by tests.
import { execFileSync } from 'node:child_process'
import { instance, type Role } from './session.ts'

if (instance.mode !== 'disposable') {
  throw new Error(
    `[fixtures] refused: ${instance.name} is a pre-provisioned target. Only the read-only suites ` +
      '(*.readonly.test.ts, *.readonly.spec.ts) run against targets.'
  )
}

// IDs from tests/db/seed.sql and tests/standalone/fixtures/test-data.sql.
export const PRODUCT = { id: '10000000-0000-4000-8000-000000000001', code: 'RQ00003GT' }
export const ARCHIVED_PRODUCT_ID = '10000000-0000-4000-8000-000000000002'
/** A second active product, to correct a label to. */
export const OTHER_PRODUCT = { id: '10000000-0000-4000-8000-000000000003', code: 'RS00170GT' }

// Bound to work that can outlive a login.
export const actorId = (role: 'editor' | 'admin' | 'super_admin' = 'editor') =>
  '00000000-0000-4000-8000-00000000000' + { super_admin: 1, admin: 2, editor: 3 }[role]

/** Runs SQL on the local test database and returns the unaligned output. */
export const sql = (query: string) =>
  execFileSync('psql', [instance.supabase.dbUrl, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8' }).trim()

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

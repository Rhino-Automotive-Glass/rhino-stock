-- What an explicit denial of stock.view.inventory does today, recorded as it
-- is (an open policy decision, not a fix): Access resolves the denial, so the
-- permission is false for that person, but Stock's read policies check only
-- the role hierarchy (current_user_hierarchy_level() >= 10). A person with a
-- role and that denial therefore still reads this customer's inventory, pieces
-- and piece history. Nothing crosses to another customer: each installation
-- is its own database. A person without a role reads nothing.
--
-- If the owner decides that the denial must hide the inventory, the read
-- policies change in a new reviewed migration, and the assertions marked
-- CURRENT POLICY below flip. Runs on a seeded installation
-- (tests/standalone/env.sh test-db). Rolls back.
BEGIN;

\ir ../../db/helpers.sql

DO $$
DECLARE
  product constant uuid := '10000000-0000-4000-8000-000000000001';
BEGIN
  -- A piece and its history, so that there is something to read.
  PERFORM pg_temp.act_as('editor');
  PERFORM public.print_stock_labels(product, 1, gen_random_uuid());
  PERFORM pg_temp.owner();

  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT u.id, p.id, false FROM auth.users u, public.permissions p
  WHERE u.email = 'viewer@example.test' AND p.app = 'stock' AND p.action = 'view' AND p.resource = 'inventory';

  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('Access resolves the denial: no stock.view.inventory',
    public.user_has_permission('stock', 'view', 'inventory'), false);
  PERFORM pg_temp.eq('the viewer still has a role', public.current_user_hierarchy_level() >= 10, true);
  -- CURRENT POLICY: the hierarchy decides, not the denied permission.
  PERFORM pg_temp.eq('CURRENT POLICY: a denied viewer still reads pieces',
    (SELECT count(*) > 0 FROM public.stock_pieces), true);
  PERFORM pg_temp.eq('CURRENT POLICY: a denied viewer still reads piece history',
    (SELECT count(*) > 0 FROM public.stock_piece_events), true);
  PERFORM pg_temp.eq('CURRENT POLICY: a denied viewer still reads manual counts',
    (SELECT count(*) > 0 FROM public.product_stock), true);
  PERFORM pg_temp.fails('a denied viewer still cannot print',
    format('SELECT public.print_stock_labels(%L, 1, gen_random_uuid())', product), '42501');

  -- The same people without the denial read the same rows.
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('an editor reads the pieces', (SELECT count(*) > 0 FROM public.stock_pieces), true);

  -- Without a role: nothing, permission or not.
  PERFORM pg_temp.act_as('norole');
  PERFORM pg_temp.eq('a person without a role has no hierarchy', coalesce(public.current_user_hierarchy_level(), 0) < 10, true);
  PERFORM pg_temp.eq('a person without a role reads no pieces', (SELECT count(*) FROM public.stock_pieces), 0::bigint);
  PERFORM pg_temp.eq('a person without a role reads no history', (SELECT count(*) FROM public.stock_piece_events), 0::bigint);
  PERFORM pg_temp.eq('a person without a role reads no counts', (SELECT count(*) FROM public.product_stock), 0::bigint);
  PERFORM pg_temp.owner();
END $$;

ROLLBACK;

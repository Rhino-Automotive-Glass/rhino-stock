-- An explicit denial of stock.view.inventory hides the inventory
-- (20261228000002_stock_inventory_view_permission.sql). Until then the read
-- policies checked only the role hierarchy, so a person with a role and that
-- denial still read this customer's inventory: these three assertions were
-- recorded here as CURRENT POLICY, with the opposite result.
--
-- The smallest statement of the rule. Every surface, role and action is in
-- tests/db/inventory_view.sql. Runs on a seeded installation
-- (tests/standalone/env.sh test-db) and on the Rhino replay
-- (tests/db/run.sh). Rolls back.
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
  -- The role is not enough: the denied permission decides.
  PERFORM pg_temp.eq('a denied viewer reads no pieces', (SELECT count(*) FROM public.stock_pieces), 0::bigint);
  PERFORM pg_temp.eq('a denied viewer reads no piece history', (SELECT count(*) FROM public.stock_piece_events), 0::bigint);
  PERFORM pg_temp.eq('a denied viewer reads no manual counts', (SELECT count(*) FROM public.product_stock), 0::bigint);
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

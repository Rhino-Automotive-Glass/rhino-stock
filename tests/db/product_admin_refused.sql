-- Product administration where products belong to Rhino Code (Phase 3A): the
-- functions exist, say so, and refuse everyone, administrators included. Runs
-- on the Rhino replay (no module state, no Access registration API) and on a
-- module installation with the rhino product source. Rolls back.
BEGIN;

\ir helpers.sql

DO $$
DECLARE
  who text;
  t text;
  v jsonb;
  v_products text := (SELECT md5(string_agg(to_jsonb(p)::text, ',' ORDER BY id)) FROM public.product_codes p);
BEGIN
  PERFORM pg_temp.eq('no product permission here',
    (SELECT count(*) FROM public.permissions WHERE app = 'stock' AND resource = 'products'), 0::bigint);
  PERFORM pg_temp.eq('no standalone table here', to_regclass('public.stock_products') IS NULL
    AND to_regclass('private.stock_product_previews') IS NULL AND to_regclass('private.stock_product_requests') IS NULL
    AND to_regclass('private.stock_product_changes') IS NULL, true);
  -- Even a permission added by hand opens nothing.
  INSERT INTO public.permissions (app, action, resource, display_name) VALUES ('stock', 'manage', 'products', 'A mano');
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT u.id, p.id, true FROM auth.users u, public.permissions p
  WHERE u.email IN ('super_admin@example.test', 'admin@example.test') AND p.app = 'stock' AND p.resource = 'products';

  FOREACH who IN ARRAY ARRAY['super_admin', 'admin', 'viewer', 'norole'] LOOP
    PERFORM pg_temp.act_as(who);
    v := public.stock_product_admin_capabilities();
    PERFORM pg_temp.eq(who || ': capabilities', (v ->> 'supported') || (v ->> 'can_manage') || (v ->> 'reason'), 'falsefalseunsupported');
    FOREACH t IN ARRAY ARRAY[
      $q$SELECT public.list_stock_products(NULL, 'all', NULL, 10)$q$,
      $q$SELECT public.create_stock_product(gen_random_uuid(), 'NO-1', '', NULL, true)$q$,
      $q$SELECT public.update_stock_product(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', 'x', '', NULL, true)$q$,
      $q$SELECT public.set_stock_product_active(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', 'x', false)$q$,
      $q$SELECT public.preview_stock_product_batch('[{"sku": "NO-1", "name": "", "barcode": null, "active": true}]')$q$,
      $q$SELECT public.confirm_stock_product_batch(gen_random_uuid(), gen_random_uuid(), 'x')$q$,
      $q$SELECT public.discard_stock_product_preview(gen_random_uuid())$q$,
      $q$SELECT public.discard_stock_product_preview(NULL)$q$] LOOP
      PERFORM pg_temp.fails(who || ' ' || t, t, '55000');
    END LOOP;
  END LOOP;
  PERFORM pg_temp.act_as('nobody');
  PERFORM pg_temp.fails('anon', 'SELECT public.stock_product_admin_capabilities()', '42501');
  PERFORM pg_temp.fails('anon lists', $q$SELECT public.list_stock_products(NULL, 'all', NULL, 10)$q$, '42501');
  PERFORM pg_temp.fails('anon discards', 'SELECT public.discard_stock_product_preview(gen_random_uuid())', '42501');

  -- The existing search is what it was.
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('product search still works',
    (SELECT string_agg(code, ',') FROM public.search_stock_products('RQ', 5)), 'RQ00003GT');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('Rhino Code''s products did not change',
    (SELECT md5(string_agg(to_jsonb(p)::text, ',' ORDER BY id)) FROM public.product_codes p), v_products);
END $$;

ROLLBACK;

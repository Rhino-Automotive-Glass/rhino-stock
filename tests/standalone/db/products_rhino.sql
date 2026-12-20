-- The Rhino-compatible product source: Stock reads public.product_codes (here
-- the SYNTHETIC stand-in of tests/standalone/fixtures/rhino-product-codes.sql)
-- only through the product interface. Runs on a seeded installation with
-- STOCK_PRODUCT_SOURCE=rhino, and on the Rhino replay (tests/db/run.sh).
-- Rolls back.
BEGIN;

\ir ../../db/helpers.sql

CREATE FUNCTION pg_temp.search(q text, lim integer DEFAULT 20) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(code, ',' ORDER BY code COLLATE "C"), '') FROM public.search_stock_products(q, lim);
$$;

DO $$
DECLARE
  v_piece bigint;
BEGIN
  PERFORM pg_temp.eq('no standalone product table', to_regclass('public.stock_products') IS NULL, true);
  PERFORM pg_temp.eq('only the adapter reads product_codes',
    (SELECT string_agg(p.oid::regprocedure::text, ',' ORDER BY p.oid::regprocedure::text COLLATE "C")
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'private') AND p.proname ~ '(stock|rack)' AND p.prosrc ~ 'product_codes'),
    'private.stock_product(uuid),private.stock_product_search(text,integer)');

  -- The interface over Rhino Code's columns.
  PERFORM pg_temp.eq('code, name, state',
    (SELECT sku || '/' || name || '/' || active || '/' || (metadata ->> 'source') || '/' || (metadata ->> 'verified')
     FROM private.stock_product('10000000-0000-4000-8000-000000000003')),
    'RS00170GT/Parabrisas de prueba/true/rhino/true');
  PERFORM pg_temp.eq('archived is inactive',
    (SELECT active FROM private.stock_product('10000000-0000-4000-8000-000000000002')), false);
  PERFORM pg_temp.eq('leading zeros kept',
    (SELECT sku FROM private.stock_product('10000000-0000-4000-8000-000000000004')), '000123');
  INSERT INTO public.product_codes (id, product_code_data, description_data, status)
  VALUES ('10000000-0000-4000-8000-000000000010', '{"generated": "DRAFT-1"}',
          '{"generated": "x", "displayName": "Nombre visible"}', 'draft');
  PERFORM pg_temp.eq('a draft is inactive, displayName wins',
    (SELECT active || '/' || name FROM private.stock_product('10000000-0000-4000-8000-000000000010')), 'false/Nombre visible');

  -- Search, as Rhino Code's own product search answered it: active codes
  -- that start with the text, in code order.
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('prefix', pg_temp.search('RS0'), 'RS00170GT');
  PERFORM pg_temp.eq('archived not offered', pg_temp.search('RQ'), 'RQ00003GT');
  PERFORM pg_temp.eq('draft not offered', pg_temp.search('DRAFT'), '');
  PERFORM pg_temp.eq('ignores case', pg_temp.search('rq0'), 'RQ00003GT');
  PERFORM pg_temp.eq('numeric prefix keeps zeros', pg_temp.search('000'), '000123');
  PERFORM pg_temp.eq('digits find codes that start with them', pg_temp.search('12'), '123');
  PERFORM pg_temp.eq('a percent sign is literal', pg_temp.search('PCT%'), 'PCT%1');
  PERFORM pg_temp.eq('an underscore is literal', pg_temp.search('U_D'), '');
  PERFORM pg_temp.eq('the answer shape',
    (SELECT to_jsonb(s) FROM public.search_stock_products('RS00170GT', 5) s),
    '{"id": "10000000-0000-4000-8000-000000000003", "code": "RS00170GT", "verified": true, "description": "Parabrisas de prueba"}'::jsonb);
  PERFORM pg_temp.act_as('approver');
  PERFORM pg_temp.fails('approver picks no products', $q$SELECT * FROM public.search_stock_products('RQ', 5)$q$, '42501');
  PERFORM pg_temp.act_as('nobody');
  PERFORM pg_temp.fails('anon cannot search', $q$SELECT * FROM public.search_stock_products('RQ', 5)$q$, '42501');

  -- Printing validates through the interface: archived and draft refused.
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.fails('print an archived product',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000002', 1, gen_random_uuid())$q$, 'P0002');
  PERFORM pg_temp.fails('print a draft product',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000010', 1, gen_random_uuid())$q$, 'P0002');
  SELECT id INTO v_piece FROM public.print_stock_labels('10000000-0000-4000-8000-000000000004', 1, gen_random_uuid());
  PERFORM pg_temp.eq('printed with the code as text',
    (SELECT etiquetado FROM public.stock_pieces WHERE id = v_piece), '000123');
  PERFORM pg_temp.eq('corrected through the interface',
    public.correct_stock_piece_product(v_piece, '10000000-0000-4000-8000-000000000003', gen_random_uuid()) ->> 'result',
    'corrected');
  PERFORM pg_temp.fails('not to an archived product',
    format($q$SELECT public.correct_stock_piece_product(%s, '10000000-0000-4000-8000-000000000002', gen_random_uuid())$q$, v_piece),
    'P0002');
  PERFORM pg_temp.owner();
END $$;

ROLLBACK;

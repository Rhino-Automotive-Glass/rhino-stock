-- The standalone product source and the product interface, without Rhino
-- Code. Runs on a seeded standalone installation. Rolls back.
BEGIN;

\ir ../../db/helpers.sql

CREATE FUNCTION pg_temp.search(q text, lim integer DEFAULT 20) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(code, ',' ORDER BY code COLLATE "C"), '') FROM public.search_stock_products(q, lim);
$$;

DO $$
DECLARE
  v_id uuid;
  v_piece bigint;
BEGIN
  PERFORM pg_temp.eq('no Rhino Code here', to_regclass('public.product_codes') IS NULL, true);
  PERFORM pg_temp.eq('no Stock function reads product_codes',
    (SELECT count(*) FROM pg_proc WHERE proname ~ '(stock|rack)' AND prosrc ~ 'product_codes'), 0::bigint);

  -- Lookup through the interface keeps codes as text.
  PERFORM pg_temp.eq('leading zeros kept',
    (SELECT sku || '/' || active FROM private.stock_product('10000000-0000-4000-8000-000000000004')), '000123/true');
  PERFORM pg_temp.eq('numeric code is its own product',
    (SELECT sku FROM private.stock_product('10000000-0000-4000-8000-000000000005')), '123');
  PERFORM pg_temp.eq('inactive product is still found by id',
    (SELECT sku || '/' || active FROM private.stock_product('10000000-0000-4000-8000-000000000007')), 'OLD-1/false');
  PERFORM pg_temp.eq('missing product', (SELECT count(*) FROM private.stock_product(gen_random_uuid())), 0::bigint);

  -- Writing products (owner only): uniqueness ignoring case, stable ids.
  PERFORM pg_temp.eq('same code in other case is the same product',
    private.stock_put_product('rq00003gt', 'Quemacocos', true, NULL, '{}'), '10000000-0000-4000-8000-000000000001'::uuid);
  PERFORM pg_temp.eq('its code is not rewritten',
    (SELECT sku FROM public.stock_products WHERE id = '10000000-0000-4000-8000-000000000001'), 'RQ00003GT');
  PERFORM pg_temp.fails('a code cannot move to another id',
    $q$SELECT private.stock_put_product('123', 'x', true, NULL, '{}', '10000000-0000-4000-8000-000000000099')$q$, '23505');
  PERFORM pg_temp.fails('duplicate code ignoring case',
    $q$INSERT INTO public.stock_products (sku, name) VALUES ('abc-100', 'x')$q$, '23505');
  PERFORM pg_temp.fails('duplicate barcode',
    $q$INSERT INTO public.stock_products (sku, name, barcode) VALUES ('NEW-1', 'x', '7501234567890')$q$, '23505');
  PERFORM pg_temp.fails('empty code', $q$SELECT private.stock_put_product('  ', 'x')$q$, '22023');
  PERFORM pg_temp.fails('untrimmed code by hand', $q$INSERT INTO public.stock_products (sku) VALUES (' X')$q$, '23514');
  v_id := private.stock_put_product('  007  ', 'Siete', true);
  PERFORM pg_temp.eq('codes are trimmed, zeros kept', (SELECT sku FROM public.stock_products WHERE id = v_id), '007');

  -- Search: who may, and what it finds.
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('prefix with leading zeros', pg_temp.search('000'), '000123');
  PERFORM pg_temp.eq('digits find only codes that start with them', pg_temp.search('12'), '123');
  PERFORM pg_temp.eq('exact numeric code', pg_temp.search('000123'), '000123');
  PERFORM pg_temp.eq('ignores case', pg_temp.search('abc'), 'ABC-100');
  PERFORM pg_temp.eq('barcode, exactly', pg_temp.search('7501234567890'), '000123');
  PERFORM pg_temp.eq('inactive products are not offered', pg_temp.search('OLD'), '');
  PERFORM pg_temp.eq('archived products are not offered', pg_temp.search('RQ'), 'RQ00003GT');
  PERFORM pg_temp.eq('a percent sign is literal', pg_temp.search('PCT%'), 'PCT%1');
  PERFORM pg_temp.eq('a lone percent sign matches nothing', pg_temp.search('%'), '');
  PERFORM pg_temp.eq('an underscore is literal', pg_temp.search('UND_'), 'UND_1');
  PERFORM pg_temp.eq('an underscore does not match any character', pg_temp.search('U_D'), '');
  PERFORM pg_temp.eq('surrounding spaces ignored', pg_temp.search('  RS0 '), 'RS00170GT');
  PERFORM pg_temp.eq('the answer shape',
    (SELECT to_jsonb(s) FROM public.search_stock_products('RS00170GT', 5) s),
    '{"id": "10000000-0000-4000-8000-000000000003", "code": "RS00170GT", "verified": true, "description": "Parabrisas de prueba"}'::jsonb);
  PERFORM pg_temp.fails('empty search', $q$SELECT * FROM public.search_stock_products('  ', 5)$q$, '22023');
  PERFORM pg_temp.fails('too long', format('SELECT * FROM public.search_stock_products(%L, 5)', repeat('A', 65)), '22023');
  PERFORM pg_temp.owner();
  INSERT INTO public.stock_products (sku, name) SELECT 'BULK-' || lpad(i::text, 3, '0'), 'x' FROM generate_series(1, 60) i;
  PERFORM pg_temp.act_as('quality_assurance');
  PERFORM pg_temp.eq('at most 50 rows', (SELECT count(*) FROM public.search_stock_products('BULK', 1000)), 50::bigint);
  PERFORM pg_temp.eq('the limit asked for', (SELECT count(*) FROM public.search_stock_products('BULK', 3)), 3::bigint);
  PERFORM pg_temp.eq('a limit below 1 is 1', (SELECT count(*) FROM public.search_stock_products('BULK', 0)), 1::bigint);
  PERFORM pg_temp.act_as('approver');
  PERFORM pg_temp.fails('approver picks no products', $q$SELECT * FROM public.search_stock_products('RQ', 5)$q$, '42501');

  -- Printing and correcting validate the product through the interface.
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.fails('print an inactive product',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000007', 1, gen_random_uuid())$q$, 'P0002');
  PERFORM pg_temp.fails('print a missing product',
    $q$SELECT public.print_stock_labels(gen_random_uuid(), 1, gen_random_uuid())$q$, 'P0002');
  SELECT id INTO v_piece FROM public.print_stock_labels('10000000-0000-4000-8000-000000000004', 1, gen_random_uuid());
  PERFORM pg_temp.eq('a numeric code is printed as text',
    (SELECT etiquetado || '/' || product_code_id FROM public.stock_pieces WHERE id = v_piece),
    '000123/10000000-0000-4000-8000-000000000004');
  PERFORM pg_temp.eq('scanned in', public.scan_stock_piece_in(v_piece, 'A14', gen_random_uuid()) ->> 'result', 'added');
  PERFORM pg_temp.fails('correct to an inactive product',
    format($q$SELECT public.correct_stock_piece_product(%s, '10000000-0000-4000-8000-000000000007', gen_random_uuid())$q$, v_piece), 'P0002');
  PERFORM pg_temp.eq('correct to another numeric code',
    public.correct_stock_piece_product(v_piece, '10000000-0000-4000-8000-000000000005', gen_random_uuid()) ->> 'result', 'corrected');
  PERFORM pg_temp.eq('history keeps both codes',
    (SELECT etiquetado_antes || '->' || etiquetado FROM public.stock_piece_events WHERE piece_id = v_piece AND action = 'corrected'),
    '000123->123');

  -- A product that becomes inactive: its pieces stay readable and countable.
  PERFORM pg_temp.owner();
  PERFORM private.stock_put_product('123', 'Código numérico sin ceros', false);
  PERFORM pg_temp.fails('a labelled product cannot be deleted',
    $q$DELETE FROM public.stock_products WHERE sku = '123'$q$, '23503');
  DELETE FROM public.stock_products WHERE sku = '007';
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('the piece keeps its code after deactivation',
    (SELECT etiquetado || '@' || ubicacion FROM public.stock_pieces WHERE id = v_piece), '123@A14');
  PERFORM pg_temp.eq('and is still counted',
    (SELECT piezas FROM public.stock_piece_counts WHERE etiquetado = '123'), 1);
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('an inactive product is no longer offered', pg_temp.search('123'), '');
  PERFORM pg_temp.eq('its piece can still be moved',
    public.pick_up_stock_pieces(ARRAY[v_piece], gen_random_uuid()) -> 'pieces' -> 0 ->> 'result', 'picked_up');
  PERFORM pg_temp.owner();
END $$;

ROLLBACK;

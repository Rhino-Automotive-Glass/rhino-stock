-- What the standalone product source did before product administration
-- (Phase 3A) and must keep doing: the owner-only helper, closed tables, and
-- every path that reads a product (search, print, reprint, correct, move,
-- count, history). Passes on the Phase 2 state (module baseline only) and
-- after every later migration. Seeded standalone installation. Rolls back.
BEGIN;

\ir ../../db/helpers.sql

DO $$
DECLARE
  who text;
  t text;
  v_id uuid;
  v_before timestamptz;
  v_piece bigint;
  v_label text;
BEGIN
  -- private.stock_put_product: the owner's upsert. Its defaults REPLACE the
  -- barcode and the metadata, and it writes even when nothing changes. That
  -- is why product administration does not use it.
  v_id := private.stock_put_product('PATH-1', 'Antes', true, '900001', '{"origen": "prueba"}');
  UPDATE public.stock_products SET updated_at = '2026-01-01' WHERE id = v_id;
  PERFORM private.stock_put_product('PATH-1', 'Antes');
  PERFORM pg_temp.eq('helper: omitted barcode and metadata are cleared',
    (SELECT barcode IS NULL AND metadata = '{}' FROM public.stock_products WHERE id = v_id), true);
  UPDATE public.stock_products SET updated_at = '2026-01-01' WHERE id = v_id;
  PERFORM private.stock_put_product('PATH-1', 'Antes');
  PERFORM pg_temp.eq('helper: an identical write still moves updated_at',
    (SELECT updated_at > '2026-01-01' FROM public.stock_products WHERE id = v_id), true);

  -- No signed-in person reaches the table or the helper, whatever the role.
  FOREACH who IN ARRAY ARRAY['super_admin', 'admin', 'editor', 'viewer', 'norole', 'nobody'] LOOP
    PERFORM pg_temp.act_as(who);
    FOREACH t IN ARRAY ARRAY[
      $q$SELECT 1 FROM public.stock_products$q$,
      $q$INSERT INTO public.stock_products (sku) VALUES ('X-1')$q$,
      $q$UPDATE public.stock_products SET active = false$q$,
      $q$DELETE FROM public.stock_products$q$,
      $q$TRUNCATE public.stock_products$q$,
      $q$SELECT private.stock_put_product('X-1', 'x')$q$,
      $q$SELECT * FROM private.stock_product('10000000-0000-4000-8000-000000000001')$q$,
      $q$SELECT * FROM private.stock_product_search('RQ', 5)$q$] LOOP
      PERFORM pg_temp.fails(who || ': ' || t, t, '42501');
    END LOOP;
  END LOOP;
  -- Nor does the service role, which Stock never uses.
  PERFORM pg_temp.owner();
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.fails('service_role reads no product', 'SELECT 1 FROM public.stock_products', '42501');
  PERFORM pg_temp.fails('service_role writes no product', $q$SELECT private.stock_put_product('X-1', 'x')$q$, '42501');
  PERFORM pg_temp.owner();

  -- A label printed while the product was active, then deactivated and renamed.
  PERFORM pg_temp.act_as('editor');
  SELECT id INTO v_piece FROM public.print_stock_labels(v_id, 1, gen_random_uuid());
  PERFORM public.scan_stock_piece_in(v_piece, 'A14', gen_random_uuid());
  v_label := (SELECT etiquetado FROM public.stock_pieces WHERE id = v_piece);
  PERFORM pg_temp.eq('search offers the active product',
    (SELECT count(*) FROM public.search_stock_products('PATH-1', 5)), 1::bigint);
  PERFORM pg_temp.owner();
  PERFORM private.stock_put_product('path-1', 'Después', false);

  PERFORM pg_temp.eq('an inactive product is still found by id',
    (SELECT sku || '/' || name || '/' || active FROM private.stock_product(v_id)), 'PATH-1/Después/false');
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('normal search does not offer it',
    (SELECT count(*) FROM public.search_stock_products('PATH-1', 5)), 0::bigint);
  PERFORM pg_temp.fails('no new labels',
    format('SELECT public.print_stock_labels(%L, 1, gen_random_uuid())', v_id), 'P0002');
  PERFORM pg_temp.fails('no direct registration',
    format($q$SELECT public.register_stock_piece(%L, 'A14', gen_random_uuid(), gen_random_uuid())$q$, v_id), 'P0002');
  PERFORM pg_temp.fails('no correction to it',
    format('SELECT public.correct_stock_piece_product(%s, %L, gen_random_uuid())', v_piece, v_id), 'P0002');
  -- Its existing label keeps working.
  PERFORM public.reprint_stock_label(v_piece, gen_random_uuid());
  PERFORM pg_temp.eq('its label is reprinted as it was',
    (SELECT etiquetado FROM public.stock_pieces WHERE id = v_piece), v_label);
  PERFORM pg_temp.eq('it is picked up',
    public.pick_up_stock_pieces(ARRAY[v_piece], gen_random_uuid()) -> 'pieces' -> 0 ->> 'result', 'picked_up');
  PERFORM public.put_down_stock_pieces(ARRAY[v_piece], 'B35', gen_random_uuid());
  PERFORM pg_temp.eq('it is counted where it is',
    (SELECT piezas FROM public.stock_piece_counts WHERE etiquetado = 'PATH-1' AND ubicacion = 'B35'), 1);
  PERFORM pg_temp.eq('its history is complete',
    (SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = v_piece),
    'printed,scanned_in,reprinted,picked_up,put_down');
  PERFORM pg_temp.eq('it can be corrected to an active product',
    public.correct_stock_piece_product(v_piece, '10000000-0000-4000-8000-000000000001', gen_random_uuid()) ->> 'result', 'corrected');
  PERFORM pg_temp.owner();
END $$;

ROLLBACK;

BEGIN;
\ir helpers.sql

DO $$
DECLARE
  row_id uuid;
  piece public.stock_pieces;
  request_id uuid := gen_random_uuid();
  placement uuid := gen_random_uuid();
  product uuid := '10000000-0000-4000-8000-000000000001';
  rack_id bigint;
  scan uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT row_id FROM public.product_stock;
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.fails('no raw counts', 'SELECT unidades FROM public.product_stock', '42501');
  PERFORM pg_temp.fails('no raw second counts', 'SELECT unidades_2 FROM public.product_stock', '42501');
  PERFORM pg_temp.eq('viewer still sees row', (SELECT count(*) FROM public.stock_manual_counts()), 1::bigint);
  PERFORM pg_temp.eq('viewer sees no count', (SELECT unidades IS NULL FROM public.stock_manual_counts()), true);
  PERFORM pg_temp.fails('viewer cannot register',
    format('SELECT public.register_stock_piece(%L, %L, %L, %L)', product, 'A14', request_id, placement), '42501');

  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.fails('cannot change first count', 'UPDATE public.product_stock SET unidades = 8', '42501');
  PERFORM pg_temp.fails('cannot claim first count',
    'UPDATE public.product_stock SET contado_por = ''editor@example.test''', '42501');
  PERFORM pg_temp.fails('cannot claim an existing second count',
    'UPDATE public.product_stock SET contado_por_2 = ''editor@example.test''', '42501');
  UPDATE public.product_stock SET unidades_2 = 6 WHERE id = row_id;
  PERFORM pg_temp.eq('second sees only own count',
    (SELECT unidades IS NULL AND unidades_2 = 6 FROM public.stock_manual_counts()), true);
  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.fails('creator cannot count twice',
    'UPDATE public.product_stock SET unidades_2 = 7', '42501');
  PERFORM pg_temp.act_as('quality_assurance');
  PERFORM pg_temp.eq('approver sees both', (SELECT unidades = 5 AND unidades_2 = 6 FROM public.stock_manual_counts()), true);
  PERFORM pg_temp.act_as('editor');
  INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, contado_por, etiquetado_por, ubicado_por)
    VALUES ('TEST', 'A14', 3, 'editor@example.test', 'editor@example.test', 'editor@example.test') RETURNING id INTO row_id;
  UPDATE public.product_stock SET unidades = 4 WHERE id = row_id;
  PERFORM pg_temp.eq('first sees own count', (SELECT unidades FROM public.stock_manual_counts() WHERE id = row_id), 4);
  PERFORM pg_temp.act_as('admin');
  UPDATE public.product_stock SET unidades_2 = 8 WHERE id = row_id;
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('first cannot see second', (SELECT unidades_2 IS NULL FROM public.stock_manual_counts() WHERE id = row_id), true);

  -- Force an error after printing. The entire registration must roll back.
  PERFORM pg_temp.fails('placement failure',
    format('SELECT public.register_stock_piece(%L, %L, %L, %L)', product, 'A14', request_id, request_id), '55000');
  PERFORM pg_temp.eq('no orphan', (SELECT count(*) FROM public.stock_pieces WHERE batch_id = request_id), 0::bigint);
  piece := public.register_stock_piece(product, 'A14', request_id, placement);
  SELECT id INTO rack_id FROM public.stock_racks WHERE name = 'A14';
  PERFORM pg_temp.fails('screen requires rack',
    format('SELECT public.pick_up_stock_pieces(ARRAY[%s], gen_random_uuid(), false)', piece.id), '22023');
  PERFORM public.scan_stock_piece_in(piece.id, 'B35', gen_random_uuid(), 'move');
  PERFORM pg_temp.eq('stale rack', public.pick_up_stock_pieces(ARRAY[piece.id], scan, false, rack_id)
    -> 'pieces' -> 0 ->> 'result', 'changed_rack');
  PERFORM pg_temp.eq('registration replay preserves move',
    (public.register_stock_piece(product, 'A14', request_id, placement)).ubicacion, 'B35');
  PERFORM pg_temp.fails('cannot change a registration destination on retry',
    format('SELECT public.register_stock_piece(%L, %L, %L, %L)', product, 'B35', request_id, placement), '55000');
  PERFORM pg_temp.eq('no pickup event', (SELECT count(*) FROM public.stock_piece_events WHERE piece_id = piece.id), 3::bigint);
END $$;
ROLLBACK;

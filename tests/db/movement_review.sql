BEGIN;
\ir helpers.sql

DO $$
DECLARE
  piece bigint;
  other bigint;
  scan uuid := gen_random_uuid();
  answer jsonb;
  product uuid := '10000000-0000-4000-8000-000000000001';
BEGIN
  PERFORM pg_temp.act_as('editor');
  piece := (public.register_stock_piece(product, 'A14', gen_random_uuid(), gen_random_uuid())).id;
  other := (public.register_stock_piece(product, 'B35', gen_random_uuid(), gen_random_uuid())).id;
  PERFORM public.pick_up_stock_pieces(ARRAY[piece], gen_random_uuid());
  answer := public.put_down_stock_pieces(ARRAY[piece,other], 'A14', scan);
  PERFORM public.pick_up_stock_pieces(ARRAY[piece,other], gen_random_uuid());
  PERFORM pg_temp.eq('replay includes skipped pieces', public.put_down_stock_pieces(ARRAY[other,piece], 'A14', scan), answer);
  PERFORM pg_temp.eq('no replayed side effects', (SELECT pieces FROM public.stock_hands WHERE email='editor@example.test'), 2::bigint);
  PERFORM pg_temp.fails('changed selection', format('SELECT public.put_down_stock_pieces(ARRAY[%s], %L, %L)', piece, 'A14', scan), '55000');
  PERFORM pg_temp.fails('changed destination', format('SELECT public.put_down_stock_pieces(ARRAY[%s,%s], NULL, %L)', piece, other, scan), '55000');
  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.fails('changed actor', format('SELECT public.put_down_stock_pieces(ARRAY[%s,%s], %L, %L)', piece, other, 'A14', scan), '55000');
  UPDATE public.stock_racks SET name='A15', area_id=(SELECT id FROM public.stock_areas WHERE name='B') WHERE name='A14';
  INSERT INTO public.stock_racks(name,area_id) SELECT 'A14',id FROM public.stock_areas WHERE name='B';
  DELETE FROM public.stock_racks WHERE name='B35';
  INSERT INTO public.stock_racks(name,area_id) SELECT 'B35',id FROM public.stock_areas WHERE name='B';
  PERFORM public.pick_up_stock_pieces(ARRAY[piece,other], gen_random_uuid());
  PERFORM public.put_down_stock_pieces(ARRAY[piece,other], NULL, gen_random_uuid());
  PERFORM pg_temp.eq('follow original rack through handover', (SELECT ubicacion FROM public.stock_pieces WHERE id=piece), 'A15');
  PERFORM pg_temp.eq('deleted rack stays in hand', (SELECT status FROM public.stock_pieces WHERE id=other), 'in_hand');
  PERFORM pg_temp.eq('historical pickup area', (SELECT bool_and(area_antes='A' AND rack_antes='A14') FROM public.stock_piece_events
    WHERE piece_id=piece AND action='picked_up'), true);
  PERFORM pg_temp.eq('destination area', (SELECT area FROM public.stock_piece_events
    WHERE piece_id=piece ORDER BY id DESC LIMIT 1), 'B');
END $$;
ROLLBACK;

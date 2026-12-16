-- Correcting the product of a label. Rolls back; any mismatch aborts.
BEGIN;

\ir helpers.sql

CREATE FUNCTION pg_temp.print() RETURNS bigint LANGUAGE sql AS $$
  SELECT id FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid());
$$;

CREATE FUNCTION pg_temp.correct(piece bigint, product text, scan uuid DEFAULT gen_random_uuid()) RETURNS text
LANGUAGE sql AS $$
  SELECT public.correct_stock_piece_product(piece, product::uuid, scan) ->> 'result';
$$;

CREATE FUNCTION pg_temp.product(piece bigint) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('/', etiquetado, product_code_id, status, ubicacion) FROM public.stock_pieces WHERE id = piece;
$$;

CREATE FUNCTION pg_temp.history(piece bigint) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = piece;
$$;

DO $$
DECLARE
  who text; piece bigint; scan uuid; n_events bigint; call text;
  rq constant text := '10000000-0000-4000-8000-000000000001';
  rs constant text := '10000000-0000-4000-8000-000000000003';
BEGIN
  -- Who may correct, and what it records ------------------------------------
  FOREACH who IN ARRAY ARRAY['super_admin', 'admin', 'editor'] LOOP
    PERFORM pg_temp.act_as(who);
    piece := pg_temp.print();
    scan := gen_random_uuid();
    PERFORM pg_temp.eq(who || ' corrects', pg_temp.correct(piece, rs, scan), 'corrected');
    PERFORM pg_temp.eq(who || ' new product', pg_temp.product(piece), 'RS00170GT/' || rs || '/printed');
    PERFORM pg_temp.eq(who || ' history', pg_temp.history(piece), 'printed,corrected');
    PERFORM pg_temp.eq(who || ' event',
      (SELECT concat_ws('|', etiquetado_antes, etiquetado, actor) FROM public.stock_piece_events
       WHERE piece_id = piece AND action = 'corrected'),
      'RQ00003GT|RS00170GT|' || who || '@example.test');
    PERFORM pg_temp.eq(who || ' same correction sent again', pg_temp.correct(piece, rs, scan), 'corrected');
    PERFORM pg_temp.eq(who || ' no second event', pg_temp.history(piece), 'printed,corrected');
  END LOOP;

  -- In a rack: stays there, and is counted under the new product -------------
  PERFORM pg_temp.act_as('editor');
  piece := pg_temp.print();
  PERFORM public.scan_stock_piece_in(piece, 'A14', gen_random_uuid());
  PERFORM pg_temp.eq('in a rack', pg_temp.correct(piece, rs), 'corrected');
  PERFORM pg_temp.eq('still in A14', pg_temp.product(piece), 'RS00170GT/' || rs || '/in_rack/A14');
  PERFORM pg_temp.eq('counted under the new product',
    (SELECT string_agg(etiquetado || '@' || ubicacion || '=' || piezas, ',' ORDER BY etiquetado) FROM public.stock_piece_counts),
    'RS00170GT@A14=1');
  PERFORM pg_temp.eq('a scan alert still says who put it there',
    public.scan_stock_piece_in(piece, 'A14', gen_random_uuid()) -> 'last' ->> 'action', 'scanned_in');

  -- Same product: nothing changes ---------------------------------------------
  PERFORM pg_temp.eq('same product', pg_temp.correct(piece, rs), 'unchanged');
  PERFORM pg_temp.eq('same product writes nothing', pg_temp.history(piece), 'printed,scanned_in,corrected');

  -- Out of stock, cancelled, unknown -------------------------------------------
  PERFORM public.scan_stock_pieces_out(ARRAY[piece], 'sold', gen_random_uuid());
  PERFORM pg_temp.eq('sold', pg_temp.correct(piece, rq), 'not_correctable');
  piece := pg_temp.print();
  PERFORM public.scan_stock_piece_in(piece, 'A14', gen_random_uuid());
  PERFORM public.scan_stock_pieces_out(ARRAY[piece], 'broken', gen_random_uuid());
  PERFORM pg_temp.eq('broken', pg_temp.correct(piece, rs), 'not_correctable');
  piece := pg_temp.print();
  PERFORM public.cancel_stock_label(piece, gen_random_uuid());
  PERFORM pg_temp.eq('cancelled', pg_temp.correct(piece, rs), 'not_correctable');
  PERFORM pg_temp.eq('cancelled stays as it was', pg_temp.product(piece), 'RQ00003GT/' || rq || '/cancelled');
  PERFORM pg_temp.eq('unknown piece', pg_temp.correct(999999999, rs), 'unknown');

  -- A product that is archived or does not exist --------------------------------
  piece := pg_temp.print();
  PERFORM pg_temp.fails('archived product',
    format('SELECT public.correct_stock_piece_product(%s, ''10000000-0000-4000-8000-000000000002'', gen_random_uuid())', piece), 'P0002');
  PERFORM pg_temp.fails('product that does not exist',
    format('SELECT public.correct_stock_piece_product(%s, gen_random_uuid(), gen_random_uuid())', piece), 'P0002');
  PERFORM pg_temp.fails('no product', format('SELECT public.correct_stock_piece_product(%s, NULL, gen_random_uuid())', piece), '22023');
  PERFORM pg_temp.fails('no scan id', format('SELECT public.correct_stock_piece_product(%s, %L, NULL)', piece, rs), '22023');
  PERFORM pg_temp.eq('refused corrections change nothing', pg_temp.product(piece) || ' ' || pg_temp.history(piece),
    'RQ00003GT/' || rq || '/printed printed');

  -- Who may not ----------------------------------------------------------------
  PERFORM pg_temp.owner();
  SELECT count(*) INTO n_events FROM public.stock_piece_events;
  FOREACH who IN ARRAY ARRAY['quality_assurance', 'approver', 'viewer', 'norole', 'anon'] LOOP
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.fails(who || ' corrects',
      format('SELECT public.correct_stock_piece_product(%s, %L, gen_random_uuid())', piece, rs), '42501');
  END LOOP;
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('refused roles wrote nothing', (SELECT count(*) FROM public.stock_piece_events), n_events);

  -- Still no way around the function ---------------------------------------------
  FOREACH who IN ARRAY ARRAY['super_admin', 'editor'] LOOP
    PERFORM pg_temp.act_as(who);
    FOREACH call IN ARRAY ARRAY[
      format('UPDATE public.stock_pieces SET etiquetado = ''X'' WHERE id = %s', piece),
      format('INSERT INTO public.stock_piece_events (piece_id, action, actor, scan_id) VALUES (%s, ''corrected'', ''x'', gen_random_uuid())', piece)
    ] LOOP
      PERFORM pg_temp.fails(who || ': ' || call, call, '42501');
    END LOOP;
  END LOOP;
END $$;

ROLLBACK;

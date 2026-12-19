-- Moving pieces through a person's hand. Rolls back; any mismatch aborts.
BEGIN;

\ir helpers.sql

CREATE FUNCTION pg_temp.print() RETURNS bigint LANGUAGE sql AS $$
  SELECT id FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid());
$$;

-- A printed piece, scanned into a rack.
CREATE FUNCTION pg_temp.racked(rack text DEFAULT 'A14') RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE piece bigint := pg_temp.print();
BEGIN
  PERFORM public.scan_stock_piece_in(piece, rack, gen_random_uuid());
  RETURN piece;
END $$;

CREATE FUNCTION pg_temp.pick(piece bigint, scan uuid DEFAULT gen_random_uuid(), scanned boolean DEFAULT true) RETURNS text
LANGUAGE sql AS $$
  SELECT public.pick_up_stock_pieces(ARRAY[piece], scan, scanned, (SELECT id FROM public.stock_racks WHERE name = 'A14')) -> 'pieces' -> 0 ->> 'result';
$$;

CREATE FUNCTION pg_temp.put(pieces bigint[], rack text, scan uuid DEFAULT gen_random_uuid()) RETURNS text
LANGUAGE sql AS $$
  SELECT (SELECT string_agg(answer ->> 'result', ',' ORDER BY (answer ->> 'id')::bigint)
          FROM jsonb_array_elements(r -> 'pieces') answer)
  FROM public.put_down_stock_pieces(pieces, rack, scan) r;
$$;

CREATE FUNCTION pg_temp.state(piece bigint) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('/', status, ubicacion, holder) FROM public.stock_pieces WHERE id = piece;
$$;

CREATE FUNCTION pg_temp.history(piece bigint) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = piece;
$$;

-- The last event of a piece: action|ubicacion|rack_antes|mano_antes|actor|sin_escaneo
CREATE FUNCTION pg_temp.last(piece bigint) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', action, coalesce(ubicacion, '-'), coalesce(rack_antes, '-'), coalesce(mano_antes, '-'),
    split_part(actor, '@', 1), sin_escaneo::text)
  FROM public.stock_piece_events WHERE piece_id = piece ORDER BY id DESC LIMIT 1;
$$;

DO $$
DECLARE
  piece bigint; other bigint; third bigint; scan uuid; answer jsonb; n_events bigint; who text;
  rs constant text := '10000000-0000-4000-8000-000000000003';
BEGIN
  -- Picking up from a rack ----------------------------------------------------
  PERFORM pg_temp.act_as('editor');
  piece := pg_temp.racked();
  scan := gen_random_uuid();
  answer := public.pick_up_stock_pieces(ARRAY[piece], scan);
  PERFORM pg_temp.eq('picked up', answer -> 'pieces' -> 0 ->> 'result', 'picked_up');
  PERFORM pg_temp.eq('answer says from where', answer -> 'pieces' -> 0 ->> 'rack', 'A14');
  PERFORM pg_temp.eq('answer has the product', answer -> 'pieces' -> 0 ->> 'etiquetado', 'RQ00003GT');
  PERFORM pg_temp.eq('in the hand', pg_temp.state(piece), 'in_hand/editor@example.test');
  PERFORM pg_temp.eq('event', pg_temp.last(piece), 'picked_up|-|A14|-|editor|false');
  PERFORM pg_temp.eq('same scan sent again', pg_temp.pick(piece, scan), 'picked_up');
  PERFORM pg_temp.eq('no second event', pg_temp.history(piece), 'printed,scanned_in,picked_up');
  PERFORM pg_temp.eq('scanned again later', pg_temp.pick(piece), 'in_your_hand');
  PERFORM pg_temp.eq('nothing written', pg_temp.history(piece), 'printed,scanned_in,picked_up');
  PERFORM pg_temp.eq('not counted in the rack any more',
    (SELECT count(*) FROM public.stock_piece_counts WHERE ubicacion = 'A14'), 0::bigint);
  PERFORM pg_temp.eq('counted in the hand',
    (SELECT concat_ws('/', etiquetado, holder, piezas) FROM public.stock_piece_counts WHERE ubicacion IS NULL),
    'RQ00003GT/editor@example.test/1');

  -- Somebody else scans it: it moves to their hand ----------------------------
  PERFORM pg_temp.act_as('admin');
  scan := gen_random_uuid();
  PERFORM pg_temp.eq('taken', pg_temp.pick(piece, scan), 'taken');
  PERFORM pg_temp.eq('in the new hand', pg_temp.state(piece), 'in_hand/admin@example.test');
  PERFORM pg_temp.eq('taken event', pg_temp.last(piece), 'taken|-|-|editor@example.test|admin|false');
  PERFORM pg_temp.eq('taken retry', pg_temp.pick(piece, scan), 'taken');
  PERFORM pg_temp.eq('taken once', pg_temp.history(piece), 'printed,scanned_in,picked_up,taken');

  -- From the rack window: only pieces still in a rack -------------------------
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('screen does not take from a hand', pg_temp.pick(piece, gen_random_uuid(), false), 'held_by_other');
  PERFORM pg_temp.eq('answer says who has it',
    public.pick_up_stock_pieces(ARRAY[piece], gen_random_uuid(), false, (SELECT id FROM public.stock_racks WHERE name = 'A14')) -> 'pieces' -> 0 ->> 'mano', 'admin@example.test');
  PERFORM pg_temp.eq('still with admin', pg_temp.state(piece), 'in_hand/admin@example.test');
  other := pg_temp.racked('B35');
  third := pg_temp.racked('B35');
  answer := public.pick_up_stock_pieces(ARRAY[third, other, other], gen_random_uuid(), false,
    (SELECT id FROM public.stock_racks WHERE name = 'B35'));
  PERFORM pg_temp.eq('each piece once, in number order',
    (SELECT string_agg((a ->> 'id') || ':' || (a ->> 'result'), ',') FROM jsonb_array_elements(answer -> 'pieces') a),
    other || ':picked_up,' || third || ':picked_up');
  PERFORM pg_temp.eq('screen pick-up is marked', pg_temp.last(other), 'picked_up|-|B35|-|editor|true');

  -- Pieces that cannot be picked up -----------------------------------------------
  third := pg_temp.print();
  PERFORM pg_temp.eq('printed, never in a rack', pg_temp.pick(third), 'not_in_stock');
  PERFORM public.cancel_stock_label(third, gen_random_uuid());
  PERFORM pg_temp.eq('cancelled', pg_temp.pick(third), 'cancelled');
  third := pg_temp.racked();
  PERFORM public.scan_stock_pieces_out(ARRAY[third], 'sold', gen_random_uuid());
  PERFORM pg_temp.eq('already out', pg_temp.pick(third), 'already_out');
  PERFORM pg_temp.eq('unknown', pg_temp.pick(999999999), 'unknown');
  PERFORM pg_temp.eq('refusals write nothing', pg_temp.history(third), 'printed,scanned_in,sold');
  PERFORM pg_temp.fails('no pieces', 'SELECT public.pick_up_stock_pieces(ARRAY[]::bigint[], gen_random_uuid())', '22023');
  PERFORM pg_temp.fails('no scan id', format('SELECT public.pick_up_stock_pieces(ARRAY[%s], NULL)', other), '22023');
  PERFORM pg_temp.fails('too many', 'SELECT public.pick_up_stock_pieces(ARRAY(SELECT generate_series(1, 201))::bigint[], gen_random_uuid())', '22023');

  -- Putting down --------------------------------------------------------------
  scan := gen_random_uuid();
  PERFORM pg_temp.eq('put down', pg_temp.put(ARRAY[other], ' a  14 ', scan), 'put_down');
  PERFORM pg_temp.eq('in the rack, its name written the usual way', pg_temp.state(other), 'in_rack/A 14');
  PERFORM pg_temp.eq('put-down event', pg_temp.last(other), 'put_down|A 14|-|editor@example.test|editor|false');
  PERFORM pg_temp.eq('put-down retry', pg_temp.put(ARRAY[other], ' a  14 ', scan), 'put_down');
  PERFORM pg_temp.eq('put down once', pg_temp.history(other), 'printed,scanned_in,picked_up,put_down');
  PERFORM pg_temp.eq('already in a rack', pg_temp.put(ARRAY[other], 'A14'), 'not_in_your_hand');
  PERFORM pg_temp.eq('somebody else''s piece', pg_temp.put(ARRAY[piece], 'A14'), 'not_in_your_hand');
  PERFORM pg_temp.eq('unknown piece', pg_temp.put(ARRAY[999999999], 'A14'), 'unknown');
  third := (SELECT id FROM public.stock_pieces WHERE holder = 'editor@example.test' ORDER BY id LIMIT 1);
  answer := public.put_down_stock_pieces(ARRAY[third], 'Z99', gen_random_uuid());
  PERFORM pg_temp.eq('unknown rack', answer ->> 'result', 'unknown_rack');
  PERFORM pg_temp.eq('unknown rack keeps it in hand', pg_temp.state(third), 'in_hand/editor@example.test');

  -- Back where they came from ---------------------------------------------------
  PERFORM pg_temp.eq('home', pg_temp.put(ARRAY[third], NULL), 'put_down');
  PERFORM pg_temp.eq('back in B35', pg_temp.state(third), 'in_rack/B35');
  piece := pg_temp.racked('B 35');
  PERFORM pg_temp.pick(piece);
  PERFORM pg_temp.owner();
  DELETE FROM public.stock_racks WHERE name = 'B 35';
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('home rack is gone', pg_temp.put(ARRAY[piece], NULL), 'no_rack');
  PERFORM pg_temp.eq('stays in hand', pg_temp.state(piece), 'in_hand/editor@example.test');

  -- Entrada of a piece in a hand: put down without a question ------------------
  PERFORM pg_temp.act_as('admin');
  answer := public.scan_stock_piece_in(piece, 'B35', gen_random_uuid());
  PERFORM pg_temp.eq('entrada puts it down', answer ->> 'result', 'put_down');
  PERFORM pg_temp.eq('entrada state', pg_temp.state(piece), 'in_rack/B35');
  PERFORM pg_temp.eq('entrada event', pg_temp.last(piece), 'put_down|B35|-|editor@example.test|admin|false');

  -- A move in Entrada now says where from -----------------------------------------
  PERFORM public.scan_stock_piece_in(piece, 'A14', gen_random_uuid(), 'move');
  PERFORM pg_temp.eq('move event', pg_temp.last(piece), 'moved|A14|B35|-|admin|false');

  -- Salida from a hand ---------------------------------------------------------------
  PERFORM pg_temp.pick(piece);
  answer := public.scan_stock_pieces_out(ARRAY[piece], 'broken', gen_random_uuid());
  PERFORM pg_temp.eq('salida from a hand', answer ->> 'result', 'saved');
  PERFORM pg_temp.eq('out, nobody holds it', pg_temp.state(piece), 'broken');
  PERFORM pg_temp.eq('salida event', pg_temp.last(piece), 'broken|-|-|admin@example.test|admin|false');

  -- Corrections and reprints in a hand ---------------------------------------------
  piece := pg_temp.racked();
  PERFORM pg_temp.pick(piece);
  PERFORM pg_temp.eq('correct in a hand',
    public.correct_stock_piece_product(piece, rs::uuid, gen_random_uuid()) ->> 'result', 'corrected');
  PERFORM pg_temp.eq('corrected, still in hand', pg_temp.state(piece), 'in_hand/admin@example.test');

  -- Who may not --------------------------------------------------------------------
  PERFORM pg_temp.owner();
  SELECT count(*) INTO n_events FROM public.stock_piece_events;
  FOREACH who IN ARRAY ARRAY['quality_assurance', 'approver', 'viewer', 'norole', 'anon'] LOOP
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.fails(who || ' picks up', format('SELECT public.pick_up_stock_pieces(ARRAY[%s], gen_random_uuid())', other), '42501');
    PERFORM pg_temp.fails(who || ' puts down', format('SELECT public.put_down_stock_pieces(ARRAY[%s], ''A14'', gen_random_uuid())', piece), '42501');
  END LOOP;
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('refused roles wrote nothing', (SELECT count(*) FROM public.stock_piece_events), n_events);

  -- The table keeps its rules ----------------------------------------------------------
  PERFORM pg_temp.fails('in a hand without a holder',
    format('UPDATE public.stock_pieces SET status = ''in_hand'', ubicacion = NULL WHERE id = %s', other), '23514');
  PERFORM pg_temp.fails('a holder outside a hand',
    format('UPDATE public.stock_pieces SET holder = ''x'' WHERE id = %s', other), '23514');
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.fails('no way around the functions',
    format('UPDATE public.stock_pieces SET holder = ''x'' WHERE id = %s', other), '42501');
END $$;

ROLLBACK;

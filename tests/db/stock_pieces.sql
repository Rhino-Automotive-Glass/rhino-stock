-- Rules of stock_pieces and its functions. Rolls back; any mismatch aborts.
BEGIN;

\ir helpers.sql

INSERT INTO public.stock_racks (name, area_id)
SELECT name, (SELECT id FROM public.stock_areas WHERE name = 'A') FROM unnest(ARRAY['COUNT-1', 'COUNT-2']) name;

CREATE FUNCTION pg_temp.print(quantity integer) RETURNS bigint[] LANGUAGE sql AS $$
  SELECT array_agg(id ORDER BY id)
  FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', quantity, gen_random_uuid());
$$;

CREATE FUNCTION pg_temp.state(piece bigint) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('@', status, ubicacion) FROM public.stock_pieces WHERE id = piece;
$$;

CREATE FUNCTION pg_temp.history(piece bigint) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = piece;
$$;

-- Who may print and scan -----------------------------------------------------
DO $$
DECLARE who text; pieces bigint[]; call text; n_pieces bigint; n_events bigint;
BEGIN
  FOREACH who IN ARRAY ARRAY['super_admin', 'admin', 'editor'] LOOP
    PERFORM pg_temp.act_as(who);
    pieces := pg_temp.print(2);
    PERFORM pg_temp.eq(who || ' prints 2', cardinality(pieces), 2);
    PERFORM pg_temp.eq(who || ' printed rows',
      (SELECT string_agg(concat_ws('/', status, etiquetado, created_by), ' ') FROM public.stock_pieces WHERE id = ANY (pieces)),
      format('printed/RQ00003GT/%1$s@example.test printed/RQ00003GT/%1$s@example.test', who));
    PERFORM pg_temp.eq(who || ' printed history', pg_temp.history(pieces[1]) || pg_temp.history(pieces[2]), 'printedprinted');
    PERFORM pg_temp.eq(who || ' scans in', public.scan_stock_piece_in(pieces[1], 'A14', gen_random_uuid()) ->> 'result', 'added');
    PERFORM pg_temp.eq(who || ' scans out', public.scan_stock_pieces_out(pieces[1:1], 'sold', gen_random_uuid()) ->> 'result', 'saved');
  END LOOP;

  PERFORM pg_temp.owner();
  SELECT count(*) INTO n_pieces FROM public.stock_pieces;
  SELECT count(*) INTO n_events FROM public.stock_piece_events;

  FOREACH who IN ARRAY ARRAY['quality_assurance', 'approver', 'viewer', 'norole', 'anon'] LOOP
    PERFORM pg_temp.act_as(who);
    FOREACH call IN ARRAY ARRAY[
      'SELECT * FROM public.print_stock_labels(''10000000-0000-4000-8000-000000000001'', 1, gen_random_uuid())',
      format('SELECT public.reprint_stock_label(%s, gen_random_uuid())', pieces[2]),
      format('SELECT public.cancel_stock_label(%s, gen_random_uuid())', pieces[2]),
      format('SELECT public.scan_stock_piece_in(%s, ''A14'', gen_random_uuid())', pieces[2]),
      format('SELECT public.scan_stock_pieces_out(ARRAY[%s]::bigint[], ''sold'', gen_random_uuid())', pieces[2])
    ] LOOP
      PERFORM pg_temp.fails(who || ': ' || call, call, '42501');
    END LOOP;
  END LOOP;

  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('refused calls wrote no pieces', (SELECT count(*) FROM public.stock_pieces), n_pieces);
  PERFORM pg_temp.eq('refused calls wrote no history', (SELECT count(*) FROM public.stock_piece_events), n_events);

  -- Reading, and no way around the functions.
  FOREACH who IN ARRAY ARRAY['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer', 'norole'] LOOP
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.eq(who || ' sees pieces', (SELECT count(*) FROM public.stock_pieces), CASE who WHEN 'norole' THEN 0 ELSE n_pieces END);
    PERFORM pg_temp.eq(who || ' sees history', (SELECT count(*) FROM public.stock_piece_events), CASE who WHEN 'norole' THEN 0 ELSE n_events END);
    FOREACH call IN ARRAY ARRAY[
      'INSERT INTO public.stock_pieces (product_code_id, etiquetado, batch_id, created_by) VALUES (gen_random_uuid(), ''X'', gen_random_uuid(), ''x'')',
      'UPDATE public.stock_pieces SET status = ''printed''',
      'DELETE FROM public.stock_pieces',
      'TRUNCATE public.stock_piece_events',
      format('INSERT INTO public.stock_piece_events (piece_id, action, actor, scan_id) VALUES (%s, ''sold'', ''x'', gen_random_uuid())', pieces[2]),
      'UPDATE public.stock_piece_events SET actor = ''x''',
      'DELETE FROM public.stock_piece_events'
    ] LOOP
      PERFORM pg_temp.fails(who || ': ' || call, call, '42501');
    END LOOP;
  END LOOP;
  PERFORM pg_temp.act_as('anon');
  PERFORM pg_temp.fails('anon reads pieces', 'SELECT * FROM public.stock_pieces', '42501');
  PERFORM pg_temp.fails('anon reads history', 'SELECT * FROM public.stock_piece_events', '42501');
END $$;

-- Printing, reprinting, cancelling -------------------------------------------
DO $$
DECLARE batch uuid := gen_random_uuid(); scan uuid := gen_random_uuid(); first bigint[]; again bigint[]; piece bigint;
BEGIN
  PERFORM pg_temp.act_as('editor');
  SELECT array_agg(id ORDER BY id) INTO first FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 2, batch);
  SELECT array_agg(id ORDER BY id) INTO again FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 2, batch);
  PERFORM pg_temp.eq('same print again: same numbers', again, first);
  PERFORM pg_temp.eq('same print again: 2 rows', (SELECT count(*) FROM public.stock_pieces WHERE batch_id = batch), 2::bigint);
  PERFORM pg_temp.eq('100 labels are allowed', cardinality(pg_temp.print(100)), 100);

  PERFORM pg_temp.fails('0 labels', 'SELECT pg_temp.print(0)', '22023');
  PERFORM pg_temp.fails('101 labels', 'SELECT pg_temp.print(101)', '22023');
  PERFORM pg_temp.fails('no quantity', 'SELECT pg_temp.print(NULL)', '22023');
  PERFORM pg_temp.fails('archived product', 'SELECT * FROM public.print_stock_labels(''10000000-0000-4000-8000-000000000002'', 1, gen_random_uuid())', 'P0002');
  PERFORM pg_temp.fails('missing product', 'SELECT * FROM public.print_stock_labels(gen_random_uuid(), 1, gen_random_uuid())', 'P0002');

  piece := first[1];
  PERFORM public.reprint_stock_label(piece, scan);
  PERFORM public.reprint_stock_label(piece, scan);
  PERFORM pg_temp.eq('reprint keeps the piece as it was', pg_temp.state(piece), 'printed');
  PERFORM pg_temp.eq('a reprint sent twice counts once', pg_temp.history(piece), 'printed,reprinted');
  PERFORM pg_temp.fails('reprint of an unknown label', 'SELECT public.reprint_stock_label(999999, gen_random_uuid())', 'P0002');

  scan := gen_random_uuid();
  PERFORM pg_temp.eq('cancel', (public.cancel_stock_label(piece, scan)).status, 'cancelled');
  PERFORM pg_temp.eq('cancel sent twice', (public.cancel_stock_label(piece, scan)).status, 'cancelled');
  PERFORM pg_temp.eq('cancel history', pg_temp.history(piece), 'printed,reprinted,cancelled');
  PERFORM pg_temp.fails('reprint of a cancelled label', format('SELECT public.reprint_stock_label(%s, gen_random_uuid())', piece), '55000');
  PERFORM pg_temp.fails('cancel of an unknown label', 'SELECT public.cancel_stock_label(999999, gen_random_uuid())', 'P0002');

  PERFORM public.scan_stock_piece_in(first[2], 'A14', gen_random_uuid());
  PERFORM pg_temp.fails('cancel of a piece in a rack', format('SELECT public.cancel_stock_label(%s, gen_random_uuid())', first[2]), '55000');
  PERFORM pg_temp.eq('it stays in the rack', pg_temp.state(first[2]), 'in_rack@A14');
END $$;

-- Scanning in ----------------------------------------------------------------
DO $$
DECLARE p bigint; scan uuid := gen_random_uuid(); r jsonb; bad text;
BEGIN
  PERFORM pg_temp.act_as('admin');
  p := (pg_temp.print(1))[1];
  r := public.scan_stock_piece_in(p, ' a  14 ', scan);
  PERFORM pg_temp.eq('first scan', r ->> 'result', 'added');
  PERFORM pg_temp.eq('rack is tidied', r #>> '{piece,ubicacion}', 'A 14');
  PERFORM pg_temp.eq('piece number is in the answer', (r #>> '{piece,id}')::bigint, p);

  PERFORM pg_temp.act_as('editor');
  r := public.scan_stock_piece_in(p, 'A 14', gen_random_uuid());
  PERFORM pg_temp.eq('same rack', r ->> 'result', 'duplicate_same_rack');
  PERFORM pg_temp.eq('says who added it', r #>> '{last,actor}', 'admin@example.test');
  PERFORM pg_temp.eq('says where', r #>> '{last,ubicacion}', 'A 14');
  PERFORM pg_temp.eq('history fields shown', (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(r -> 'last') k), 'action,actor,created_at,ubicacion');
  PERFORM pg_temp.eq('a repeated request is not a duplicate', public.scan_stock_piece_in(p, 'A 14', scan) ->> 'result', 'added');
  PERFORM pg_temp.eq('duplicates leave no trace', pg_temp.history(p), 'printed,scanned_in');
  PERFORM public.reprint_stock_label(p, gen_random_uuid());
  PERFORM pg_temp.eq('a reprint does not hide who added it',
    public.scan_stock_piece_in(p, 'A 14', gen_random_uuid()) #>> '{last,actor}', 'admin@example.test');

  PERFORM pg_temp.eq('other rack', public.scan_stock_piece_in(p, 'B35', gen_random_uuid()) ->> 'result', 'duplicate_other_rack');
  PERFORM pg_temp.eq('"return" does not move', public.scan_stock_piece_in(p, 'B35', gen_random_uuid(), 'return') ->> 'result', 'duplicate_other_rack');
  PERFORM pg_temp.eq('still in the first rack', pg_temp.state(p), 'in_rack@A 14');
  scan := gen_random_uuid();
  PERFORM pg_temp.eq('move', public.scan_stock_piece_in(p, 'b35', scan, 'move') ->> 'result', 'moved');
  PERFORM pg_temp.eq('move sent twice', public.scan_stock_piece_in(p, 'b35', scan, 'move') ->> 'result', 'moved');
  PERFORM pg_temp.eq('moved', pg_temp.state(p), 'in_rack@B35');
  PERFORM pg_temp.eq('move history', pg_temp.history(p), 'printed,scanned_in,reprinted,moved');

  PERFORM public.scan_stock_pieces_out(ARRAY[p], 'sold', gen_random_uuid());
  r := public.scan_stock_piece_in(p, 'A14', gen_random_uuid());
  PERFORM pg_temp.eq('sold piece', r ->> 'result', 'already_out');
  PERFORM pg_temp.eq('sold piece: last action', r #>> '{last,action}', 'sold');
  PERFORM pg_temp.eq('"move" does not return it', public.scan_stock_piece_in(p, 'A14', gen_random_uuid(), 'move') ->> 'result', 'already_out');
  PERFORM pg_temp.eq('still sold', pg_temp.state(p), 'sold');
  scan := gen_random_uuid();
  PERFORM pg_temp.eq('return', public.scan_stock_piece_in(p, 'A14', scan, 'return') ->> 'result', 'returned');
  PERFORM pg_temp.eq('return sent twice', public.scan_stock_piece_in(p, 'A14', scan, 'return') ->> 'result', 'returned');
  PERFORM pg_temp.eq('returned', pg_temp.state(p), 'in_rack@A14');

  p := (pg_temp.print(1))[1];
  PERFORM public.cancel_stock_label(p, gen_random_uuid());
  PERFORM pg_temp.eq('cancelled label', public.scan_stock_piece_in(p, 'A14', gen_random_uuid()) ->> 'result', 'cancelled');
  PERFORM pg_temp.eq('cancelled label is not returned', public.scan_stock_piece_in(p, 'A14', gen_random_uuid(), 'return') ->> 'result', 'cancelled');
  r := public.scan_stock_piece_in(999999, 'A14', gen_random_uuid());
  PERFORM pg_temp.eq('unknown label', r, '{"result": "unknown", "piece": null, "last": null}'::jsonb);

  FOREACH bad IN ARRAY ARRAY['', '   ', repeat('x', 41)] LOOP
    PERFORM pg_temp.fails('rack "' || bad || '"', format('SELECT public.scan_stock_piece_in(%s, %L, gen_random_uuid())', p, bad), '22023');
  END LOOP;
  PERFORM pg_temp.fails('unknown confirmation', format('SELECT public.scan_stock_piece_in(%s, ''A14'', gen_random_uuid(), ''force'')', p), '22023');
END $$;

-- Counting -------------------------------------------------------------------
DO $$
DECLARE ps bigint[]; who text;
BEGIN
  PERFORM pg_temp.act_as('editor');
  ps := pg_temp.print(4);
  PERFORM public.scan_stock_piece_in(ps[1], 'count-1', gen_random_uuid());
  PERFORM public.scan_stock_piece_in(ps[2], 'count-1', gen_random_uuid());
  PERFORM public.scan_stock_piece_in(ps[3], 'count-2', gen_random_uuid());
  PERFORM public.scan_stock_pieces_out(ps[3:3], 'sold', gen_random_uuid());
  FOREACH who IN ARRAY ARRAY['editor', 'quality_assurance', 'viewer', 'norole'] LOOP
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.eq(who || ' sees pieces per product and rack',
      (SELECT string_agg(concat_ws('/', etiquetado, ubicacion, piezas), ' ') FROM public.stock_piece_counts WHERE ubicacion LIKE 'COUNT-%'),
      CASE who WHEN 'norole' THEN NULL ELSE 'RQ00003GT/COUNT-1/2' END);
  END LOOP;
  PERFORM pg_temp.act_as('anon');
  PERFORM pg_temp.fails('anon reads counts', 'SELECT * FROM public.stock_piece_counts', '42501');
END $$;

-- Scanning out ---------------------------------------------------------------
DO $$
DECLARE ps bigint[]; scan uuid := gen_random_uuid(); r jsonb; n bigint;
BEGIN
  PERFORM pg_temp.act_as('editor');
  ps := pg_temp.print(5);
  PERFORM public.scan_stock_piece_in(ps[1], 'A14', gen_random_uuid());
  PERFORM public.scan_stock_piece_in(ps[2], 'A14', gen_random_uuid());

  -- An older client cannot take a never-stocked piece out.
  r := public.scan_stock_pieces_out(ps[1:3], 'sold', gen_random_uuid());
  PERFORM pg_temp.eq('never stocked', r #>> '{pieces,2,problem}', 'not_in_stock');
  PERFORM pg_temp.eq('no partial exit', pg_temp.state(ps[1]), 'in_rack@A14');
  PERFORM public.scan_stock_piece_in(ps[3], 'A14', gen_random_uuid());
  r := public.scan_stock_pieces_out(ps[1:3] || ps[1], 'sold', scan);
  PERFORM pg_temp.eq('sell three', r ->> 'result', 'saved');
  PERFORM pg_temp.eq('three in the answer', jsonb_array_length(r -> 'pieces'), 3);
  PERFORM pg_temp.eq('all sold, no rack', concat_ws(',', pg_temp.state(ps[1]), pg_temp.state(ps[2]), pg_temp.state(ps[3])), 'sold,sold,sold');
  PERFORM pg_temp.eq('history keeps the rack it left',
    (SELECT ubicacion FROM public.stock_piece_events WHERE piece_id = ps[1] AND action = 'sold'), 'A14');
  SELECT count(*) INTO n FROM public.stock_piece_events;
  PERFORM pg_temp.eq('same list again', public.scan_stock_pieces_out(ps[1:3], 'sold', scan) ->> 'result', 'saved');
  PERFORM pg_temp.eq('same list again: no new history', (SELECT count(*) FROM public.stock_piece_events), n);

  r := public.scan_stock_pieces_out(ps[1:1], 'broken', scan);
  PERFORM pg_temp.eq('same list with another reason is not a retry', r #>> '{pieces,0,problem}', 'already_out');
  PERFORM pg_temp.eq('it stays sold', pg_temp.state(ps[1]), 'sold');

  PERFORM public.scan_stock_piece_in(ps[4], 'B35', gen_random_uuid());
  PERFORM public.cancel_stock_label(ps[5], gen_random_uuid());
  r := public.scan_stock_pieces_out(ARRAY[ps[4], ps[1], ps[5], 999999], 'broken', gen_random_uuid());
  PERFORM pg_temp.eq('one bad piece stops the list', r ->> 'result', 'conflict');
  PERFORM pg_temp.eq('and says which',
    (SELECT string_agg(coalesce(e ->> 'problem', 'ok'), ',' ORDER BY (e ->> 'id')::bigint) FROM jsonb_array_elements(r -> 'pieces') e),
    'already_out,ok,cancelled,unknown');
  PERFORM pg_temp.eq('nothing changed', concat_ws(',', pg_temp.state(ps[4]), pg_temp.state(ps[1])), 'in_rack@B35,sold');
  PERFORM public.scan_stock_pieces_out(ps[4:4], 'broken', gen_random_uuid());
  PERFORM pg_temp.eq('broken', pg_temp.state(ps[4]), 'broken');

  PERFORM pg_temp.fails('reason "lost"', format('SELECT public.scan_stock_pieces_out(ARRAY[%s]::bigint[], ''lost'', gen_random_uuid())', ps[1]), '22023');
  PERFORM pg_temp.fails('no reason', format('SELECT public.scan_stock_pieces_out(ARRAY[%s]::bigint[], NULL, gen_random_uuid())', ps[1]), '22023');
  PERFORM pg_temp.fails('empty list', 'SELECT public.scan_stock_pieces_out(ARRAY[]::bigint[], ''sold'', gen_random_uuid())', '22023');
  PERFORM pg_temp.fails('201 pieces', 'SELECT public.scan_stock_pieces_out((SELECT array_agg(g) FROM generate_series(1, 201) g), ''sold'', gen_random_uuid())', '22023');
END $$;

-- Scan first: no writes before confirmation, only the reviewed group changes.
CREATE FUNCTION pg_temp.versions(ids bigint[]) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_object_agg(x ->> 'id', x -> 'version') FROM jsonb_array_elements(public.check_stock_scans(ids)) x;
$$;

DO $$
DECLARE
  ps bigint[]; dest jsonb; checked jsonb; scan uuid := gen_random_uuid(); r jsonb;
BEGIN
  PERFORM pg_temp.act_as('editor');
  ps := pg_temp.print(3);
  PERFORM public.scan_stock_piece_in(ps[2], 'A14', gen_random_uuid());
  PERFORM public.scan_stock_piece_in(ps[3], 'A14', gen_random_uuid());
  SELECT jsonb_build_object('areaId', a.id, 'area', a.name, 'id', b.id, 'name', b.name)
    INTO dest FROM public.stock_areas a JOIN public.stock_racks b ON b.area_id = a.id WHERE b.name = 'B35';
  checked := pg_temp.versions(ps);
  PERFORM pg_temp.eq('mixed entry blocked', public.apply_stock_scan_batch(checked,'in',scan,dest)->>'result','changed');
  PERFORM pg_temp.eq('mixed move blocked', public.apply_stock_scan_batch(checked,'move',scan,dest)->>'result','changed');
  PERFORM pg_temp.eq('mixed exit blocked', public.apply_stock_scan_batch(checked,'sold',scan,NULL)->>'result','changed');
  PERFORM pg_temp.eq('no entry yet', pg_temp.history(ps[1]), 'printed');
  PERFORM pg_temp.eq('no move yet', pg_temp.history(ps[2]), 'printed,scanned_in');
  checked := pg_temp.versions(ps[1:1]);
  PERFORM pg_temp.eq('destination changed', public.apply_stock_scan_batch(checked,'in',scan,dest || '{"area":"renamed"}')->>'result','unknown_rack');
  PERFORM pg_temp.eq('new group', public.apply_stock_scan_batch(checked,'in',scan,dest)->>'result','saved');
  PERFORM pg_temp.eq('retry', public.apply_stock_scan_batch(checked,'in',scan,dest)->>'result','saved');
  PERFORM pg_temp.eq('entry once', pg_temp.history(ps[1]), 'printed,scanned_in');
  checked := pg_temp.versions(ps[2:3]);
  PERFORM pg_temp.eq('move', public.apply_stock_scan_batch(pg_temp.versions(ps[2:2]),'move',gen_random_uuid(),dest)->>'result','saved');
  PERFORM pg_temp.eq('move recorded', pg_temp.history(ps[2]), 'printed,scanned_in,moved');
  PERFORM pg_temp.eq('no-op move', public.apply_stock_scan_batch(pg_temp.versions(ps[2:2]),'move',gen_random_uuid(),dest)->>'result','same_rack');
  PERFORM pg_temp.eq('stale group', public.apply_stock_scan_batch(checked,'sold',gen_random_uuid(),NULL)->>'result','changed');
  PERFORM pg_temp.eq('no partial sale', pg_temp.state(ps[3]), 'in_rack@A14');
  r := public.apply_stock_scan_batch(pg_temp.versions(ps[3:3]),'broken',gen_random_uuid(),NULL);
  PERFORM pg_temp.eq('exit', r->>'result', 'saved');
  PERFORM pg_temp.eq('broken recorded', pg_temp.history(ps[3]), 'printed,scanned_in,broken');
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.fails('no scanner access', 'SELECT public.check_stock_scans(ARRAY[1]::bigint[])', '42501');
END $$;

ROLLBACK;

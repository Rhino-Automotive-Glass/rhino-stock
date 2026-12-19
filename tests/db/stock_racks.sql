-- Rules of stock_areas and stock_racks. Rolls back; any mismatch aborts.
BEGIN;

\ir helpers.sql

CREATE FUNCTION pg_temp.racks() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(a.name || ':' || r.name, ' ' ORDER BY r.name COLLATE "C")
  FROM public.stock_racks r JOIN public.stock_areas a ON a.id = r.area_id;
$$;

-- Who may read and change them ------------------------------------------------
DO $$
DECLARE who text; call text; a bigint; before text;
BEGIN
  SELECT id INTO a FROM public.stock_areas WHERE name = 'A';
  before := pg_temp.racks();

  FOREACH who IN ARRAY ARRAY['super_admin', 'admin'] LOOP
    PERFORM pg_temp.act_as(who);
    INSERT INTO public.stock_areas (name) VALUES (' patio  ' || who);
    INSERT INTO public.stock_racks (name, area_id)
      SELECT 'p-1 ' || who, id FROM public.stock_areas WHERE name = upper('patio ' || who);
    PERFORM pg_temp.eq(who || ' adds, tidied and signed',
      (SELECT concat_ws('/', r.name, r.updated_by, a.name, a.updated_by)
       FROM public.stock_racks r JOIN public.stock_areas a ON a.id = r.area_id WHERE r.name LIKE 'P-1 %'),
      format('P-1 %s/%s@example.test/PATIO %s/%s@example.test', upper(who), who, upper(who), who));
    UPDATE public.stock_racks SET name = 'p-2', area_id = a WHERE name LIKE 'P-1 %';
    DELETE FROM public.stock_racks WHERE name = 'P-2' AND area_id = a;
    DELETE FROM public.stock_areas WHERE name LIKE 'PATIO %';
    PERFORM pg_temp.eq(who || ' changes and deletes', pg_temp.racks(), before);
  END LOOP;

  FOREACH who IN ARRAY ARRAY['editor', 'quality_assurance', 'approver', 'viewer', 'norole'] LOOP
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.eq(who || ' reads', coalesce(pg_temp.racks(), ''), CASE who WHEN 'norole' THEN '' ELSE before END);
    PERFORM pg_temp.fails(who || ' adds an area', 'INSERT INTO public.stock_areas (name) VALUES (''X'')', '42501');
    PERFORM pg_temp.fails(who || ' adds a rack', format('INSERT INTO public.stock_racks (name, area_id) VALUES (''X1'', %s)', a), '42501');
    UPDATE public.stock_areas SET name = name || 'X';
    UPDATE public.stock_racks SET name = name || 'X';
    DELETE FROM public.stock_racks;
    DELETE FROM public.stock_areas;
  END LOOP;

  PERFORM pg_temp.act_as('anon');
  FOREACH call IN ARRAY ARRAY[
    'SELECT * FROM public.stock_areas', 'SELECT * FROM public.stock_racks',
    'INSERT INTO public.stock_areas (name) VALUES (''X'')', 'DELETE FROM public.stock_racks'
  ] LOOP
    PERFORM pg_temp.fails('anon: ' || call, call, '42501');
  END LOOP;

  -- Nobody signs for somebody else.
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.fails('signing as another person', 'UPDATE public.stock_racks SET updated_by = ''x''', '42501');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('refused calls changed nothing', pg_temp.racks(), before);

  -- A person without a role who was given the scan permission has to see the racks.
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT u.id, p.id, true FROM auth.users u, public.permissions p
  WHERE u.email = 'norole@example.test' AND p.app = 'stock' AND p.action = 'scan';
  PERFORM pg_temp.act_as('norole');
  PERFORM pg_temp.eq('scanning without a role', pg_temp.racks(), before);
  PERFORM pg_temp.owner();
END $$;

-- Names --------------------------------------------------------------------------
DO $$
DECLARE a bigint; bad text;
BEGIN
  PERFORM pg_temp.act_as('admin');
  SELECT id INTO a FROM public.stock_areas WHERE name = 'A';
  PERFORM pg_temp.fails('same area', 'INSERT INTO public.stock_areas (name) VALUES (''  a '')', '23505');
  PERFORM pg_temp.fails('same rack, in another area',
    'INSERT INTO public.stock_racks (name, area_id) SELECT ''a14'', id FROM public.stock_areas WHERE name = ''B''', '23505');
  FOREACH bad IN ARRAY ARRAY['', '  ', repeat('x', 41)] LOOP
    PERFORM pg_temp.fails('area "' || bad || '"', format('INSERT INTO public.stock_areas (name) VALUES (%L)', bad), '23514');
    PERFORM pg_temp.fails('rack "' || bad || '"', format('INSERT INTO public.stock_racks (name, area_id) VALUES (%L, %s)', bad, a), '23514');
  END LOOP;
  PERFORM pg_temp.fails('rack without an area', 'INSERT INTO public.stock_racks (name) VALUES (''X1'')', '23502');
  PERFORM pg_temp.fails('rack in an unknown area', 'INSERT INTO public.stock_racks (name, area_id) VALUES (''X1'', 999999)', '23503');
  PERFORM pg_temp.owner();
END $$;

-- Pieces and their rack ------------------------------------------------------------
DO $$
DECLARE pieces bigint[]; scan constant uuid := gen_random_uuid();
BEGIN
  PERFORM pg_temp.act_as('editor');
  SELECT array_agg(id ORDER BY id) INTO pieces
  FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 2, gen_random_uuid());
  PERFORM pg_temp.fails('a rack that is not in the list',
    format('SELECT public.scan_stock_piece_in(%s, ''Z99'', gen_random_uuid())', pieces[1]), '23503');
  PERFORM pg_temp.eq('and nothing was saved',
    (SELECT status || count(e.id) FROM public.stock_pieces p JOIN public.stock_piece_events e ON e.piece_id = p.id
     WHERE p.id = pieces[1] GROUP BY p.status), 'printed1');
  PERFORM public.scan_stock_piece_in(pieces[1], 'A14', scan);
  PERFORM public.scan_stock_piece_in(pieces[2], 'B35', gen_random_uuid());

  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.fails('deleting a rack with pieces', 'DELETE FROM public.stock_racks WHERE name = ''A14''', '23503');
  PERFORM pg_temp.fails('deleting an area with racks', 'DELETE FROM public.stock_areas WHERE name = ''B''', '23503');
  UPDATE public.stock_racks SET name = ' b-01' WHERE name = 'B35';
  UPDATE public.stock_racks SET name = 'c01' WHERE name = 'A14';
  PERFORM pg_temp.eq('the pieces follow the new name',
    (SELECT string_agg(ubicacion, ' ' ORDER BY id) FROM public.stock_pieces WHERE id = ANY (pieces)), 'C01 B-01');
  PERFORM pg_temp.eq('the manual count too, and only that rack',
    (SELECT string_agg(concat_ws('/', ubicacion, unidades, ubicado_por), ' ') FROM public.stock_manual_counts()), 'B-01/5/admin@example.test');
  PERFORM pg_temp.eq('the history keeps the old one',
    (SELECT ubicacion FROM public.stock_piece_events WHERE piece_id = pieces[1] AND action = 'scanned_in'), 'A14');

  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('a retry after the change is still the first scan',
    public.scan_stock_piece_in(pieces[1], 'A14', scan) ->> 'result', 'added');
  PERFORM pg_temp.fails('the old name is gone',
    format('SELECT public.scan_stock_piece_in(%s, ''B35'', gen_random_uuid(), ''move'')', pieces[1]), '23503');
  PERFORM public.scan_stock_pieces_out(pieces[1:1], 'sold', gen_random_uuid());

  PERFORM pg_temp.act_as('admin');
  DELETE FROM public.stock_racks WHERE name = 'C01';
  PERFORM pg_temp.eq('an empty rack can be deleted', (SELECT count(*) FROM public.stock_racks WHERE name = 'C01'), 0::bigint);
  PERFORM pg_temp.owner();
END $$;

ROLLBACK;

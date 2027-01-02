-- Who sees the inventory (20261228000002_stock_inventory_view_permission.sql):
-- every surface that shows it, for every role, with stock.view.inventory given,
-- denied and given back, and next to every other Stock permission; what each
-- action answers to a person who may not see it; and the two narrow reads.
-- Runs on the Rhino replay (tests/db/run.sh) and on both module installations
-- (tests/standalone/env.sh test-db). Rolls back.
BEGIN;

\ir helpers.sql

-- An individual grant (true) or denial (false), or neither (null), over the role.
CREATE FUNCTION pg_temp.override(who text, permission text, is_granted boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.owner();
  DELETE FROM public.user_permissions up USING auth.users u, public.permissions p
  WHERE up.user_id = u.id AND up.permission_id = p.id AND u.email = who || '@example.test'
    AND p.app = 'stock' AND p.action || '.' || p.resource = permission;
  IF is_granted IS NOT NULL THEN
    INSERT INTO public.user_permissions (user_id, permission_id, granted)
    SELECT u.id, p.id, is_granted FROM auth.users u, public.permissions p
    WHERE u.email = who || '@example.test' AND p.app = 'stock' AND p.action || '.' || p.resource = permission;
    IF NOT FOUND THEN RAISE EXCEPTION 'no % or no %', who, permission; END IF;
  END IF;
END $$;

-- Rows that the current person reads, surface by surface. `racks` apart.
CREATE FUNCTION pg_temp.reads() RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ',
    'pieces=' || (SELECT count(*) FROM public.stock_pieces),
    'events=' || (SELECT count(*) FROM public.stock_piece_events),
    'stock=' || (SELECT count(*) FROM public.product_stock),
    'counts=' || (SELECT count(*) FROM public.stock_manual_counts()),
    'totals=' || (SELECT count(*) FROM public.stock_piece_counts),
    'hand_pieces=' || (SELECT count(*) FROM public.stock_hand_pieces),
    'hands=' || (SELECT count(*) FROM public.stock_hands),
    -- The places of the filters: today's racks are the rack list, below.
    'past_places=' || (SELECT count(*) FROM public.stock_movement_places m WHERE NOT EXISTS (
      SELECT 1 FROM public.stock_areas a LEFT JOIN public.stock_racks r ON r.area_id = a.id
      WHERE (a.name, r.name) IS NOT DISTINCT FROM (m.area, m.rack))),
    'people=' || (SELECT count(*) FROM public.stock_movement_people))
$$;
CREATE FUNCTION pg_temp.racks_read() RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.stock_areas) || '/' || (SELECT count(*) FROM public.stock_racks)
$$;
-- What a person without the permission reads.
CREATE FUNCTION pg_temp.nothing() RETURNS text LANGUAGE sql AS
$$ SELECT 'pieces=0 events=0 stock=0 counts=0 totals=0 hand_pieces=0 hands=0 past_places=0 people=0'::text $$;

DO $$
DECLARE
  roles constant text[] := ARRAY['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer'];
  others constant text[] := ARRAY['create.inventory', 'adjust_inventory.inventory', 'approve.inventory',
    'delete.inventory', 'print.labels', 'scan.inventory', 'manage.racks'];
  product constant uuid := '10000000-0000-4000-8000-000000000001';
  other_product constant uuid := '10000000-0000-4000-8000-000000000003';
  everything text;
  every_rack text;
  who text;
  permission text;
  ids bigint[];
  labels bigint[];
  held bigint[];
  piece bigint;
  answer jsonb;
  whole jsonb;
  label public.stock_pieces;
  scan uuid;
  batch uuid;
  v_id uuid;
  v_at timestamptz;
  n bigint;
BEGIN
  -- Something on every surface: free labels, pieces in two racks, in two hands, sold.
  PERFORM pg_temp.act_as('admin');
  SELECT array_agg(id) INTO ids FROM public.print_stock_labels(product, 8, gen_random_uuid());
  PERFORM public.scan_stock_piece_in(i, 'A14', gen_random_uuid()) FROM unnest(ids[1:4]) i;
  PERFORM public.scan_stock_piece_in(ids[5], 'B35', gen_random_uuid());
  PERFORM public.pick_up_stock_pieces(ids[3:3], gen_random_uuid());
  PERFORM public.scan_stock_pieces_out(ids[4:4], 'sold', gen_random_uuid());
  PERFORM pg_temp.act_as('editor');
  PERFORM public.pick_up_stock_pieces(ids[5:5], gen_random_uuid());
  -- And a rack that is no longer there, in the history.
  PERFORM pg_temp.act_as('admin');
  INSERT INTO public.stock_racks (name, area_id) SELECT 'YA NO', id FROM public.stock_areas WHERE name = 'A';
  PERFORM public.scan_stock_piece_in(ids[8], 'YA NO', gen_random_uuid());
  PERFORM public.scan_stock_pieces_out(ids[8:8], 'broken', gen_random_uuid());
  DELETE FROM public.stock_racks WHERE name = 'YA NO';
  PERFORM pg_temp.owner();
  everything := pg_temp.reads();
  -- As the owner there is no session, so no counts through the function.
  everything := replace(everything, 'counts=0', 'counts=' || (SELECT count(*) FROM public.product_stock));
  every_rack := pg_temp.racks_read();
  IF everything ~ '=0( |$)' OR every_rack ~ '0/|/0' THEN
    RAISE EXCEPTION 'FAIL nothing to hide on some surface: % %', everything, every_rack;
  END IF;

  -- 1. Every role, as registered: sees everything, as before.
  FOREACH who IN ARRAY roles LOOP
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.eq(who || ' sees', pg_temp.reads(), everything);
    PERFORM pg_temp.eq(who || ' sees the racks', pg_temp.racks_read(), every_rack);
  END LOOP;

  -- 2. The same with an individual denial: nothing, whatever the role. The rack
  -- list stays for who scans or manages racks.
  FOREACH who IN ARRAY roles LOOP
    PERFORM pg_temp.override(who, 'view.inventory', false);
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.eq('denied ' || who || ' keeps the role', public.current_user_hierarchy_level() >= 10, true);
    PERFORM pg_temp.eq('denied ' || who || ' sees', pg_temp.reads(), pg_temp.nothing());
    PERFORM pg_temp.eq('denied ' || who || ' and the racks', pg_temp.racks_read(),
      CASE WHEN who IN ('super_admin', 'admin', 'editor') THEN every_rack ELSE '0/0' END);
    -- By number, as a QR link does, and by exact place.
    PERFORM pg_temp.eq('denied ' || who || ' finds no piece by its number',
      (SELECT count(*) FROM public.stock_pieces WHERE id = ids[1]), 0::bigint);
    PERFORM pg_temp.eq('denied ' || who || ' finds no movement of a rack',
      (SELECT count(*) FROM public.stock_piece_events WHERE ubicacion = 'A14'), 0::bigint);
    -- And given back, in the same session: everything.
    PERFORM pg_temp.override(who, 'view.inventory', NULL);
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.eq(who || ' sees again', pg_temp.reads() || ' ' || pg_temp.racks_read(), everything || ' ' || every_rack);
  END LOOP;

  -- 3. No other permission gives the view back, alone or all together.
  PERFORM pg_temp.override('viewer', 'view.inventory', false);
  FOREACH permission IN ARRAY others LOOP
    PERFORM pg_temp.override('viewer', permission, true);
    PERFORM pg_temp.act_as('viewer');
    PERFORM pg_temp.eq('denied, with ' || permission, pg_temp.reads(), pg_temp.nothing());
    PERFORM pg_temp.eq('denied, with ' || permission || ': racks', pg_temp.racks_read(),
      CASE WHEN permission IN ('scan.inventory', 'manage.racks') THEN every_rack ELSE '0/0' END);
    PERFORM pg_temp.override('viewer', permission, NULL);
  END LOOP;
  FOREACH permission IN ARRAY others LOOP PERFORM pg_temp.override('viewer', permission, true); END LOOP;
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('denied, with all the others', pg_temp.reads(), pg_temp.nothing());
  FOREACH permission IN ARRAY others LOOP PERFORM pg_temp.override('viewer', permission, NULL); END LOOP;
  PERFORM pg_temp.override('viewer', 'view.inventory', NULL);

  -- 4. The role's own grant taken away: the same as a denial, until the person
  -- gets one of their own.
  PERFORM pg_temp.owner();
  DELETE FROM public.role_permissions rp USING public.roles r, public.permissions p
  WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = 'viewer'
    AND p.app = 'stock' AND p.action = 'view' AND p.resource = 'inventory';
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('a role without the grant', pg_temp.reads() || ' ' || pg_temp.racks_read(), pg_temp.nothing() || ' 0/0');
  PERFORM pg_temp.override('viewer', 'view.inventory', true);
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('an individual grant over it', pg_temp.reads(), everything);
  PERFORM pg_temp.override('viewer', 'view.inventory', NULL);

  -- 5. Without a role: nothing, as before, also with the permission itself.
  PERFORM pg_temp.act_as('norole');
  PERFORM pg_temp.eq('no role', pg_temp.reads() || ' ' || pg_temp.racks_read(), pg_temp.nothing() || ' 0/0');
  PERFORM pg_temp.override('norole', 'view.inventory', true);
  PERFORM pg_temp.act_as('norole');
  PERFORM pg_temp.eq('no role, with the permission', pg_temp.reads() || ' ' || pg_temp.racks_read(), pg_temp.nothing() || ' 0/0');
  PERFORM pg_temp.override('norole', 'view.inventory', NULL);
  -- With scan: the rack list, as before; and nothing through the narrow reads.
  PERFORM pg_temp.override('norole', 'scan.inventory', true);
  PERFORM pg_temp.override('norole', 'print.labels', true);
  PERFORM pg_temp.act_as('norole');
  PERFORM pg_temp.eq('no role, with scan', pg_temp.reads() || ' ' || pg_temp.racks_read(), pg_temp.nothing() || ' ' || every_rack);
  answer := public.pick_up_stock_pieces(ids[1:1], gen_random_uuid());
  PERFORM pg_temp.eq('no role: what a pick-up answers', answer,
    jsonb_build_object('pieces', jsonb_build_array(jsonb_build_object(
      'id', ids[1], 'etiquetado', NULL, 'result', 'picked_up', 'rack', NULL, 'mano', NULL))));
  PERFORM pg_temp.eq('no role: no hand to read', (SELECT count(*) FROM public.stock_own_hand()), 0::bigint);
  SELECT (public.print_stock_labels(product, 1, 'aaaaaaaa-0000-4000-8000-000000000001')).id INTO piece;
  PERFORM pg_temp.eq('no role: no labels to read',
    (SELECT count(*) FROM public.stock_labels_to_print('aaaaaaaa-0000-4000-8000-000000000001', NULL)), 0::bigint);
  PERFORM public.put_down_stock_pieces(ids[1:1], 'A14', gen_random_uuid());
  PERFORM pg_temp.override('norole', 'scan.inventory', NULL);
  PERFORM pg_temp.override('norole', 'print.labels', NULL);

  -- Signed out: refused, not empty.
  PERFORM pg_temp.act_as('nobody');
  FOREACH who IN ARRAY ARRAY['public.stock_pieces', 'public.stock_piece_events', 'public.product_stock',
    'public.stock_piece_counts', 'public.stock_hand_pieces', 'public.stock_hands', 'public.stock_movement_places',
    'public.stock_movement_people', 'public.stock_areas', 'public.stock_racks', 'public.stock_manual_counts()',
    'public.stock_own_hand()', 'public.stock_labels_to_print(gen_random_uuid(), NULL)'] LOOP
    PERFORM pg_temp.fails('signed out: ' || who, 'SELECT 1 FROM ' || who, '42501');
  END LOOP;

  -- 6. Scanning without the view: the same effect, and only number and result back.
  PERFORM pg_temp.override('editor', 'view.inventory', false);
  PERFORM pg_temp.act_as('editor');
  scan := gen_random_uuid();
  PERFORM pg_temp.eq('denied: a new piece in', public.scan_stock_piece_in(ids[6], 'A14', scan),
    '{"result": "added", "piece": null, "last": null}'::jsonb);
  PERFORM pg_temp.eq('denied: the same scan again', public.scan_stock_piece_in(ids[6], 'A14', scan),
    '{"result": "added", "piece": null, "last": null}'::jsonb);
  PERFORM pg_temp.eq('denied: in this rack already', public.scan_stock_piece_in(ids[2], 'A14', gen_random_uuid()),
    '{"result": "duplicate_same_rack", "piece": null, "last": null}'::jsonb);
  PERFORM pg_temp.eq('denied: in another rack, not which', public.scan_stock_piece_in(ids[2], 'B35', gen_random_uuid()),
    '{"result": "duplicate_other_rack", "piece": null, "last": null}'::jsonb);
  PERFORM pg_temp.eq('denied: moves it all the same', public.scan_stock_piece_in(ids[2], 'B35', gen_random_uuid(), 'move'),
    '{"result": "moved", "piece": null, "last": null}'::jsonb);
  PERFORM pg_temp.eq('denied: already out, not why', public.scan_stock_piece_in(ids[4], 'A14', gen_random_uuid()),
    '{"result": "already_out", "piece": null, "last": null}'::jsonb);
  PERFORM pg_temp.eq('denied: no such label', public.scan_stock_piece_in(999999999, 'A14', gen_random_uuid()),
    '{"result": "unknown", "piece": null, "last": null}'::jsonb);
  answer := public.check_stock_scans(ids);
  PERFORM pg_temp.eq('scan-only: no product, location or holder',
    (SELECT count(*) FROM jsonb_array_elements(answer) x
     WHERE coalesce(x ->> 'etiquetado', x ->> 'ubicacion', x ->> 'holder') IS NOT NULL), 0::bigint);
  PERFORM pg_temp.eq('scan-only: eligible for entry', answer #>> '{6,result}', 'new');
  -- A list with a problem changes nothing, so it must not be a way to read 200 pieces.
  PERFORM pg_temp.owner();
  n := (SELECT count(*) FROM public.stock_piece_events);
  PERFORM pg_temp.act_as('editor');
  answer := public.scan_stock_pieces_out(ids || 999999999::bigint, 'sold', gen_random_uuid());
  PERFORM pg_temp.eq('denied: a refused list', answer ->> 'result', 'conflict');
  PERFORM pg_temp.eq('denied: a refused list says only number and problem',
    (SELECT string_agg(k || '=' || coalesce(v, 'null'), ' ' ORDER BY k)
     FROM (SELECT f.key AS k, string_agg(DISTINCT CASE WHEN f.key = 'id' THEN 'id' ELSE f.value END, '+') AS v
           FROM jsonb_array_elements(answer -> 'pieces') p, jsonb_each_text(p.value) f GROUP BY f.key) x),
    'etiquetado=null id=id problem=already_out+not_in_stock+unknown status=null ubicacion=null');
  answer := public.pick_up_stock_pieces(ids[1:4], gen_random_uuid(), false, 1);
  PERFORM pg_temp.eq('denied: a pick-up from a screen',
    (SELECT string_agg(concat_ws(':', p.value ->> 'result', p.value ->> 'etiquetado', p.value ->> 'rack', p.value ->> 'mano'), ' ')
     FROM jsonb_array_elements(answer -> 'pieces') p) ~ '^[a-z_ ]+$', true);
  PERFORM pg_temp.eq('denied: that every field is there, null',
    (SELECT string_agg(DISTINCT f.key, ' ' ORDER BY f.key) FROM jsonb_array_elements(answer -> 'pieces') p, jsonb_each(p.value) f),
    'etiquetado id mano rack result');

  -- Own hand: the numbers, only the caller's.
  PERFORM pg_temp.owner();
  held := ARRAY(SELECT id FROM public.stock_pieces WHERE holder = 'editor@example.test' ORDER BY id);
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('denied: the own hand', ARRAY(SELECT id FROM public.stock_own_hand()), held);
  PERFORM pg_temp.eq('nobody else''s piece in it', ids[3] = ANY (held), false);
  answer := public.pick_up_stock_pieces(ids[3:3], gen_random_uuid());
  PERFORM pg_temp.eq('denied: takes a piece from another hand, not whose', answer,
    jsonb_build_object('pieces', jsonb_build_array(jsonb_build_object(
      'id', ids[3], 'etiquetado', NULL, 'result', 'taken', 'rack', NULL, 'mano', NULL))));
  -- Back to its rack: it goes, and the answer does not say where.
  scan := gen_random_uuid();
  answer := public.put_down_stock_pieces(ids[5:5], NULL, scan);
  PERFORM pg_temp.eq('denied: puts it back, not where', answer,
    jsonb_build_object('result', 'saved', 'pieces', jsonb_build_array(jsonb_build_object(
      'id', ids[5], 'etiquetado', NULL, 'result', 'put_down', 'ubicacion', NULL))));
  PERFORM pg_temp.eq('denied: the stored answer, the same', public.put_down_stock_pieces(ids[5:5], NULL, scan), answer);
  PERFORM pg_temp.eq('denied: a rack that is not there', public.put_down_stock_pieces(ids[3:3], 'NO HAY', gen_random_uuid()),
    '{"result": "unknown_rack", "pieces": []}'::jsonb);
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('it did go back to its rack', (SELECT status || ' ' || ubicacion FROM public.stock_pieces WHERE id = ids[5]), 'in_rack B35');
  -- What was stored is whole: given back with the permission, it says where.
  PERFORM pg_temp.override('editor', 'view.inventory', NULL);
  PERFORM pg_temp.act_as('editor');
  whole := public.put_down_stock_pieces(ids[5:5], NULL, scan);
  PERFORM pg_temp.eq('given back: the whole stored answer', whole #>> '{pieces,0,ubicacion}', 'B35');
  PERFORM pg_temp.eq('given back: the whole piece', public.scan_stock_piece_in(ids[5], 'A14', gen_random_uuid()) #>> '{piece,ubicacion}', 'B35');
  PERFORM pg_temp.eq('given back: who did the last thing',
    public.scan_stock_piece_in(ids[5], 'A14', gen_random_uuid()) #>> '{last,actor}', 'editor@example.test');

  -- 7. Printing without the view: the label (number and product), nothing else of the piece.
  PERFORM pg_temp.override('editor', 'view.inventory', false);
  PERFORM pg_temp.act_as('editor');
  batch := gen_random_uuid();
  SELECT array_agg(p.id ORDER BY p.id) INTO labels FROM public.print_stock_labels(product, 2, batch) p;
  PERFORM pg_temp.eq('denied: prints', cardinality(labels), 2);
  PERFORM pg_temp.eq('denied: what a print answers',
    (SELECT string_agg(DISTINCT array_to_string(ARRAY[p.etiquetado, p.status, p.ubicacion, p.holder, p.created_by, p.product_code_id::text], '|', '-'), ' ')
     FROM public.print_stock_labels(product, 2, batch) p), 'RQ00003GT|-|-|-|-|-');
  PERFORM pg_temp.eq('denied: the labels to print',
    (SELECT string_agg(l.id || l.etiquetado || (l.batch_id = batch AND l.created_at = now()), ' ' ORDER BY l.id) FROM public.stock_labels_to_print(batch) l),
    labels[1] || 'RQ00003GTtrue ' || labels[2] || 'RQ00003GTtrue');
  PERFORM pg_temp.eq('denied: not somebody else''s label', (SELECT count(*) FROM public.stock_labels_to_print(NULL, ids[7])), 0::bigint);
  label := public.reprint_stock_label(ids[7], gen_random_uuid());
  PERFORM pg_temp.eq('denied: a reprint', concat_ws(' ', label.id = ids[7], label.etiquetado, label.status, label.created_by), 't RQ00003GT');
  PERFORM pg_temp.eq('denied: then it is theirs to print',
    (SELECT etiquetado FROM public.stock_labels_to_print(p_piece_id => ids[7])), 'RQ00003GT');
  PERFORM pg_temp.fails('one or the other', 'SELECT * FROM public.stock_labels_to_print()', '22023');
  PERFORM pg_temp.fails('not both', format('SELECT * FROM public.stock_labels_to_print(%L, %s)', batch, labels[1]), '22023');
  PERFORM pg_temp.eq('denied: a correction', public.correct_stock_piece_product(ids[7], other_product, gen_random_uuid()),
    '{"result": "corrected", "piece": null}'::jsonb);
  PERFORM pg_temp.eq('denied: nothing to correct', public.correct_stock_piece_product(ids[7], other_product, gen_random_uuid()),
    '{"result": "unchanged", "piece": null}'::jsonb);
  PERFORM pg_temp.eq('denied: too late to correct', public.correct_stock_piece_product(ids[4], other_product, gen_random_uuid()),
    '{"result": "not_correctable", "piece": null}'::jsonb);
  label := public.cancel_stock_label(ids[7], gen_random_uuid());
  PERFORM pg_temp.eq('denied: a cancellation answers only the number', jsonb_strip_nulls(to_jsonb(label)), jsonb_build_object('id', ids[7]));
  PERFORM pg_temp.eq('denied: a cancelled label is not printed again', (SELECT count(*) FROM public.stock_labels_to_print(NULL, ids[7])), 0::bigint);
  label := public.register_stock_piece(product, 'A14', gen_random_uuid(), gen_random_uuid());
  PERFORM pg_temp.eq('denied: registers a new piece', concat_ws(' ', label.id > labels[2], label.etiquetado, label.status, label.ubicacion), 't RQ00003GT');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('it is in its rack', (SELECT status || ' ' || ubicacion FROM public.stock_pieces WHERE id = label.id), 'in_rack A14');
  PERFORM pg_temp.eq('and the correction and the cancellation were made',
    (SELECT status || ' ' || etiquetado FROM public.stock_pieces WHERE id = ids[7]), 'cancelled RS00170GT');

  -- 8. Racks without the view: managed, not looked into.
  PERFORM pg_temp.override('admin', 'view.inventory', false);
  PERFORM pg_temp.override('admin', 'scan.inventory', false);
  PERFORM pg_temp.act_as('admin');
  INSERT INTO public.stock_areas (name) VALUES ('SIN VER');
  INSERT INTO public.stock_racks (name, area_id) SELECT 'SV 1', id FROM public.stock_areas WHERE name = 'SIN VER';
  UPDATE public.stock_racks SET name = 'SV 2' WHERE name = 'SV 1';
  PERFORM pg_temp.eq('denied: manages racks', (SELECT count(*) FROM public.stock_racks WHERE name = 'SV 2'), 1::bigint);
  DELETE FROM public.stock_racks WHERE name = 'SV 2';
  PERFORM pg_temp.fails('denied: a rack with pieces stays', $q$DELETE FROM public.stock_racks WHERE name = 'A14'$q$, '23503');
  PERFORM pg_temp.eq('denied: and sees no piece in it', pg_temp.reads(), pg_temp.nothing());

  -- 9. Manual counts. Adding one needs only its permission; the others act on a
  -- row that the person sees.
  PERFORM pg_temp.act_as('editor');
  INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
  VALUES ('SIN VER', 'A14', 7, 'editor@example.test', 'editor@example.test', 'editor@example.test');
  PERFORM pg_temp.fails('denied: not read back',
    $q$INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
       VALUES ('SIN VER 2', 'A14', 7, 'editor@example.test', 'editor@example.test', 'editor@example.test') RETURNING id$q$, '42501');
  PERFORM pg_temp.eq('denied: the own count is not listed either', (SELECT count(*) FROM public.stock_manual_counts()), 0::bigint);
  PERFORM pg_temp.owner();
  SELECT id, updated_at INTO v_id, v_at FROM public.product_stock WHERE etiquetado = 'SIN VER';
  PERFORM pg_temp.eq('denied: it was added', v_id IS NOT NULL, true);
  PERFORM pg_temp.act_as('admin');
  UPDATE public.product_stock SET unidades_2 = 9 WHERE id = v_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pg_temp.eq('denied: no change on a row not seen', n, 0::bigint);
  UPDATE public.product_stock SET confirmado_por = 'admin@example.test' WHERE id = v_id AND updated_at = v_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pg_temp.eq('denied: no confirmation either', n, 0::bigint);
  DELETE FROM public.product_stock WHERE id = v_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pg_temp.eq('denied: nor deletion', n, 0::bigint);

  -- Seeing the row and seeing the other person's number are two permissions.
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.override('viewer', 'view.inventory', true);
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('blind for who only views', (SELECT unidades IS NULL FROM public.stock_manual_counts() c WHERE c.id = v_id), true);
  PERFORM pg_temp.override('viewer', 'approve.inventory', true);
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('whole for who also confirms', (SELECT unidades FROM public.stock_manual_counts() c WHERE c.id = v_id), 7);
  PERFORM pg_temp.override('viewer', 'view.inventory', false);
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('nothing for who confirms and may not view', (SELECT count(*) FROM public.stock_manual_counts()), 0::bigint);
  PERFORM pg_temp.fails('and the numbers are on no other path', 'SELECT unidades FROM public.product_stock', '42501');
  PERFORM pg_temp.owner();
END $$;

ROLLBACK;

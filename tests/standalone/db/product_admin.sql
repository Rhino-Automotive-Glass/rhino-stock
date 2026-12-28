-- Product administration in a standalone installation (Phase 3A): who may,
-- validation, versions, retries, batch preview and confirmation, audit.
-- docs/platform/phase-3a-handoff.md is the contract. Two sessions at once are
-- in tests/standalone/product-concurrency.sh. Seeded installation. Rolls back.
BEGIN;

\ir ../../db/helpers.sql

-- Runs a statement that must fail with this SQLSTATE; returns its DETAIL.
CREATE FUNCTION pg_temp.refused(label text, statement text, want text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    IF SQLSTATE <> want THEN
      RAISE EXCEPTION 'FAIL %: got % (%), want %', label, SQLSTATE, SQLERRM, want;
    END IF;
    RETURN nullif(v_detail, '')::jsonb;
  END;
  RAISE EXCEPTION 'FAIL %: succeeded, want %', label, want;
END $$;
-- 'field:code' of every error in a refusal or a preview row.
CREATE FUNCTION pg_temp.codes(errors jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg((e ->> 'field') || ':' || (e ->> 'code'), ',' ORDER BY (e ->> 'field') || ':' || (e ->> 'code') COLLATE "C")
  FROM jsonb_array_elements(errors) e;
$$;
CREATE FUNCTION pg_temp.item(sku text, name text, barcode text, active boolean) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('sku', sku, 'name', name, 'barcode', barcode, 'active', active);
$$;
-- Everything a product screen must never change, and the products themselves.
CREATE FUNCTION pg_temp.inventory() RETURNS text LANGUAGE sql AS $$
  SELECT md5(concat(
    (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_pieces x),
    (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_piece_events x),
    (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_racks x),
    (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.product_stock x)));
$$;
CREATE FUNCTION pg_temp.catalog() RETURNS text LANGUAGE sql AS $$
  SELECT md5(string_agg(to_jsonb(x)::text, ',' ORDER BY id)) FROM public.stock_products x;
$$;
-- The version a signed-in manager sees for a code.
CREATE FUNCTION pg_temp.version_of(code text) RETURNS text LANGUAGE sql AS $$
  SELECT i ->> 'version' FROM jsonb_array_elements(public.list_stock_products(code, 'all', NULL, 100) -> 'items') i
  WHERE i ->> 'sku' = code;
$$;

-- Labels that exist before any administration.
SELECT pg_temp.act_as('editor');
SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000001', 2, '20000000-0000-4000-8000-0000000000a1');
SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000004', 1, '20000000-0000-4000-8000-0000000000a2');
SELECT pg_temp.owner();

-- Who may ------------------------------------------------------------------------
INSERT INTO public.user_permissions (user_id, permission_id, granted)
SELECT u.id, p.id, u.email = 'viewer@example.test' FROM auth.users u, public.permissions p
WHERE u.email IN ('viewer@example.test', 'admin@example.test')
  AND p.app = 'stock' AND p.action = 'manage' AND p.resource = 'products';

DO $$
DECLARE
  who text;
  t text;
  v jsonb;
  calls constant text[] := ARRAY[
    $q$SELECT public.list_stock_products(NULL, 'all', NULL, 10)$q$,
    $q$SELECT public.create_stock_product(gen_random_uuid(), 'NO-1', '', NULL, true)$q$,
    $q$SELECT public.update_stock_product(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', 'x', '', NULL, true)$q$,
    $q$SELECT public.set_stock_product_active(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', 'x', false)$q$,
    $q$SELECT public.preview_stock_product_batch('[{"sku": "NO-1", "name": "", "barcode": null, "active": true}]')$q$,
    $q$SELECT public.confirm_stock_product_batch(gen_random_uuid(), gen_random_uuid(), 'x')$q$];
BEGIN
  -- super_admin by role; the viewer by an individual grant.
  FOREACH who IN ARRAY ARRAY['super_admin', 'viewer'] LOOP
    PERFORM pg_temp.act_as(who);
    v := public.stock_product_admin_capabilities();
    PERFORM pg_temp.eq(who || ' manages products', (v ->> 'supported') || (v ->> 'can_manage') || coalesce(v ->> 'reason', '-'), 'truetrue-');
    PERFORM pg_temp.eq(who || ' lists products',
      jsonb_array_length(public.list_stock_products(NULL, 'all', NULL, 100) -> 'items'), 9);
  END LOOP;
  -- The grant gives no inventory rights, and inventory rights give no products.
  PERFORM pg_temp.fails('managing products does not print',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid())$q$, '42501');
  PERFORM pg_temp.fails('nor search products for inventory',
    $q$SELECT * FROM public.search_stock_products('RQ', 5)$q$, '42501');

  -- A denied administrator, roles without the permission, and no role at all.
  FOREACH who IN ARRAY ARRAY['admin', 'editor', 'quality_assurance', 'approver', 'norole'] LOOP
    PERFORM pg_temp.act_as(who);
    v := public.stock_product_admin_capabilities();
    PERFORM pg_temp.eq(who || ' does not manage products', (v ->> 'supported') || (v ->> 'can_manage') || (v ->> 'reason'), 'truefalsepermission');
    PERFORM pg_temp.eq(who || ': capabilities name no product', v::text ~ 'RQ|000123|items', false);
    FOREACH t IN ARRAY calls LOOP
      PERFORM pg_temp.eq(who || ' refused without detail: ' || t, pg_temp.refused(who || ' ' || t, t, '42501'), NULL::jsonb);
    END LOOP;
  END LOOP;

  -- Signed out: not even the capability.
  PERFORM pg_temp.act_as('nobody');
  FOREACH t IN ARRAY calls || 'SELECT public.stock_product_admin_capabilities()'::text LOOP
    PERFORM pg_temp.fails('anon ' || t, t, '42501');
  END LOOP;

  -- Nor the service role, which Stock never uses.
  PERFORM pg_temp.owner();
  PERFORM set_config('role', 'service_role', true);
  FOREACH t IN ARRAY calls || 'SELECT public.stock_product_admin_capabilities()'::text LOOP
    PERFORM pg_temp.fails('service_role ' || t, t, '42501');
  END LOOP;

  -- An individual grant is enough without any role, and works only for products.
  PERFORM pg_temp.owner();
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT '00000000-0000-4000-8000-000000000007', id, true FROM public.permissions
  WHERE app = 'stock' AND action = 'manage' AND resource = 'products';
  PERFORM pg_temp.act_as('norole');
  PERFORM pg_temp.eq('no role, granted: manages', public.stock_product_admin_capabilities() ->> 'can_manage', 'true');
  PERFORM pg_temp.eq('no role, granted: sees no piece', (SELECT count(*) FROM public.stock_pieces), 0::bigint);
  PERFORM pg_temp.owner();
  DELETE FROM public.user_permissions WHERE user_id = '00000000-0000-4000-8000-000000000007';

  -- An explicit denial beats super_admin too.
  PERFORM pg_temp.owner();
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT '00000000-0000-4000-8000-000000000001', id, false FROM public.permissions
  WHERE app = 'stock' AND action = 'manage' AND resource = 'products';
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.fails('a denied super_admin', calls[1], '42501');
  PERFORM pg_temp.eq('and is told so', public.stock_product_admin_capabilities() ->> 'can_manage', 'false');
  PERFORM pg_temp.owner();
  DELETE FROM public.user_permissions WHERE user_id = '00000000-0000-4000-8000-000000000001';

  -- A manager still cannot reach tables or private functions.
  PERFORM pg_temp.act_as('super_admin');
  FOREACH t IN ARRAY ARRAY[
    'SELECT 1 FROM public.stock_products', 'UPDATE public.stock_products SET active = false',
    'SELECT 1 FROM private.stock_product_previews', 'SELECT 1 FROM private.stock_product_requests',
    'SELECT 1 FROM private.stock_product_changes', 'DELETE FROM private.stock_product_changes',
    $q$SELECT private.stock_put_product('X-1', 'x')$q$, $q$SELECT private.stock_product_plan('[]')$q$] LOOP
    PERFORM pg_temp.fails('manager: ' || t, t, '42501');
  END LOOP;
  PERFORM pg_temp.owner();
END $$;

-- Search -------------------------------------------------------------------------
DO $$
DECLARE
  v jsonb;
  v_skus text;
  v_after text;
  v_pages integer := 0;
  found_by record;
BEGIN
  PERFORM pg_temp.act_as('super_admin');
  FOR found_by IN SELECT * FROM (VALUES
    ('part of a code, any case', 'q0000', 'all', 'RQ00003GT,RQ00009GT'),
    ('part of a name, any case', 'PRUEBA', 'all', 'RQ00003GT,RS00170GT'),
    ('a barcode', '7501234567890', 'all', '000123'),
    ('digits', '123', 'all', '000123,123'),
    ('active only', NULL, 'active', '000123,123,ABC-100,PCT%1,RQ00003GT,RS00170GT,UND_1'),
    ('inactive only', NULL, 'inactive', 'OLD-1,RQ00009GT'),
    ('inactive and text', 'old', 'inactive', 'OLD-1'),
    ('active and text of an inactive one', 'old', 'active', ''),
    ('a percent sign is literal', '%', 'all', 'PCT%1'),
    ('an underscore is literal', '_', 'all', 'UND_1'),
    ('blank text is no filter', '  ', 'inactive', 'OLD-1,RQ00009GT')) AS x(label, q, status, want)
  LOOP
    v := public.list_stock_products(found_by.q, found_by.status, NULL, 100);
    SELECT coalesce(string_agg(i ->> 'sku', ',' ORDER BY i ->> 'sku' COLLATE "C"), '') INTO v_skus FROM jsonb_array_elements(v -> 'items') i;
    PERFORM pg_temp.eq('search by ' || found_by.label, v_skus, found_by.want);
    PERFORM pg_temp.eq('total of ' || found_by.label, (v ->> 'total')::integer, jsonb_array_length(v -> 'items'));
  END LOOP;

  -- Exactly these fields: no metadata.
  v := public.list_stock_products('000123', 'all', NULL, 1) -> 'items' -> 0;
  PERFORM pg_temp.eq('product fields', (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(v) k),
    'active,barcode,created_at,id,name,sku,updated_at,version');

  -- Pages: every product once, in the same order.
  v_skus := '';
  LOOP
    v := public.list_stock_products(NULL, 'all', v_after, 4);
    v_pages := v_pages + 1;
    v_skus := v_skus || (SELECT string_agg(i ->> 'sku', ',' ORDER BY n) || ';' FROM jsonb_array_elements(v -> 'items') WITH ORDINALITY x(i, n));
    v_after := v ->> 'next_after';
    EXIT WHEN v_after IS NULL OR v_pages > 5;
  END LOOP;
  PERFORM pg_temp.eq('three pages', v_pages, 3);
  PERFORM pg_temp.eq('every product once', (SELECT count(*) || '/' || count(DISTINCT s) FROM regexp_split_to_table(trim(TRAILING ';' FROM v_skus), '[,;]') s), '9/9');
  PERFORM pg_temp.eq('limits are kept', jsonb_array_length(public.list_stock_products(NULL, 'all', NULL, 0) -> 'items'), 1);
  PERFORM pg_temp.fails('unknown filter', $q$SELECT public.list_stock_products(NULL, 'archived', NULL, 5)$q$, '22023');
  PERFORM pg_temp.fails('no filter', $q$SELECT public.list_stock_products(NULL, NULL, NULL, 5)$q$, '22023');
  PERFORM pg_temp.fails('too long', format($q$SELECT public.list_stock_products(%L, 'all', NULL, 5)$q$, repeat('a', 101)), '22023');
  PERFORM pg_temp.owner();
END $$;

-- One product at a time ------------------------------------------------------------
DO $$
DECLARE
  v jsonb;
  v_again jsonb;
  v_detail jsonb;
  v_id uuid;
  v_version text;
  v_row public.stock_products;
  v_place text;
  v_inventory constant text := pg_temp.inventory();
  bad record;
  request constant uuid := '50000000-0000-4000-8000-000000000001';
BEGIN
  PERFORM pg_temp.act_as('super_admin');
  -- Create: trimmed, zeros kept, blank barcode is none.
  v := public.create_stock_product(request, '  00077 ', ' Setenta y siete ', '  ', true);
  v_id := (v -> 'product' ->> 'id')::uuid;
  PERFORM pg_temp.eq('created', (v ->> 'result') || '/' || (v -> 'product' ->> 'sku') || '/' || (v -> 'product' ->> 'name')
    || '/' || coalesce(v -> 'product' ->> 'barcode', '-') || '/' || (v -> 'product' ->> 'active'), 'created/00077/Setenta y siete/-/true');
  -- The same request again: the same answer, one product, one record.
  v_again := public.create_stock_product(request, '  00077 ', ' Setenta y siete ', '  ', true);
  PERFORM pg_temp.eq('a repeated request gets the same answer', v_again, v);
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('created once', (SELECT count(*) FROM public.stock_products WHERE sku = '00077'), 1::bigint);
  PERFORM pg_temp.eq('recorded once', (SELECT count(*) FROM private.stock_product_changes WHERE request_id = request), 1::bigint);
  PERFORM pg_temp.act_as('super_admin');
  v_detail := pg_temp.refused('the request with other data',
    format($q$SELECT public.create_stock_product(%L, '00078', '', NULL, true)$q$, request), '55000');
  PERFORM pg_temp.eq('says why', v_detail ->> 'code', 'request_reused');
  v_detail := pg_temp.refused('the request for another operation',
    format($q$SELECT public.set_stock_product_active(%L, %L, 'x', false)$q$, request, v_id), '55000');
  PERFORM pg_temp.eq('says why too', v_detail ->> 'code', 'request_reused');
  PERFORM pg_temp.act_as('viewer');
  v_detail := pg_temp.refused('the request of another person',
    format($q$SELECT public.create_stock_product(%L, '  00077 ', ' Setenta y siete ', '  ', true)$q$, request), '55000');
  PERFORM pg_temp.eq('gives nothing away', v_detail, '{"code": "request_reused"}'::jsonb);
  PERFORM pg_temp.act_as('super_admin');

  -- Validation, called directly.
  FOR bad IN SELECT * FROM (VALUES
    ('no code', '   ', 'x', NULL, true, '22023', 'sku:required'),
    ('null code', NULL, 'x', NULL, true, '22023', 'sku:required'),
    ('65 characters', repeat('A', 65), 'x', NULL, true, '22023', 'sku:too_long'),
    ('a tab in the code', E'AB\tC', 'x', NULL, true, '22023', 'sku:invalid_characters'),
    ('a no-break space after the code', U&'ABC-100\00A0', 'x', NULL, true, '22023', 'sku:invalid_characters'),
    ('name of 301', 'N-1', repeat('n', 301), NULL, true, '22023', 'name:too_long'),
    ('barcode of 65', 'N-1', 'x', repeat('9', 65), true, '22023', 'barcode:too_long'),
    ('status not given', 'N-1', 'x', NULL, NULL, '22023', 'active:required'),
    ('several at once', '', repeat('n', 301), NULL, NULL, '22023', 'active:required,name:too_long,sku:required'),
    ('existing code', 'RQ00003GT', 'x', NULL, true, '23505', 'sku:taken'),
    ('existing code, other case', ' rq00003gt', 'x', NULL, true, '23505', 'sku:taken'),
    ('inactive existing code', 'old-1', 'x', NULL, true, '23505', 'sku:taken'),
    ('barcode of another product', 'N-1', 'x', '7501234567890', true, '23505', 'barcode:taken')
  ) AS x(label, sku, name, barcode, active, state, codes) LOOP
    v_detail := pg_temp.refused(bad.label, format('SELECT public.create_stock_product(gen_random_uuid(), %L, %L, %L, %L)',
      bad.sku, bad.name, bad.barcode, bad.active), bad.state);
    PERFORM pg_temp.eq(bad.label || ' (' || bad.sku || ')', pg_temp.codes(v_detail -> 'errors'), bad.codes);
  END LOOP;
  PERFORM pg_temp.eq('no request id', pg_temp.refused('no request id',
    $q$SELECT public.create_stock_product(NULL, 'N-1', '', NULL, true)$q$, '22023') ->> 'code', 'invalid_request');
  -- 64 and 300 characters fit; different zeros are different products.
  PERFORM public.create_stock_product(gen_random_uuid(), repeat('Z', 64), repeat('n', 300), repeat('9', 64), false);
  PERFORM pg_temp.eq('another number of zeros', public.create_stock_product(gen_random_uuid(), '0123', '', '0750', true) ->> 'result', 'created');
  PERFORM pg_temp.eq('its barcode without the zero is free',
    public.create_stock_product(gen_random_uuid(), '00123', '', '750', true) ->> 'result', 'created');

  -- Edit with the version seen. Metadata, id, code and creation date stay.
  PERFORM pg_temp.owner();
  SELECT * INTO v_row FROM public.stock_products WHERE sku = 'RQ00003GT';
  PERFORM pg_temp.act_as('super_admin');
  v_version := pg_temp.version_of('RQ00003GT');
  v := public.update_stock_product('50000000-0000-4000-8000-000000000002', v_row.id, v_version, 'Quemacocos nuevo', '0012', true);
  PERFORM pg_temp.eq('edited', (v ->> 'result') || '/' || (v -> 'product' ->> 'sku') || '/' || (v -> 'product' ->> 'barcode'), 'updated/RQ00003GT/0012');
  PERFORM pg_temp.eq('with a new version', v -> 'product' ->> 'version' <> v_version, true);
  PERFORM pg_temp.eq('the listed version is that one', pg_temp.version_of('RQ00003GT'), v -> 'product' ->> 'version');
  PERFORM pg_temp.eq('a repeated edit gets the same answer, though the version moved on',
    public.update_stock_product('50000000-0000-4000-8000-000000000002', v_row.id, v_version, 'Quemacocos nuevo', '0012', true), v);
  v_detail := pg_temp.refused('an edit from the old version',
    format($q$SELECT public.update_stock_product(gen_random_uuid(), %L, %L, 'Otro', NULL, true)$q$, v_row.id, v_version), '55000');
  PERFORM pg_temp.eq('is stale, and shows the current product', (v_detail ->> 'code') || '/' || (v_detail -> 'current' ->> 'name'), 'stale_version/Quemacocos nuevo');
  PERFORM pg_temp.eq('no version', pg_temp.refused('no version',
    format($q$SELECT public.update_stock_product(gen_random_uuid(), %L, NULL, 'Otro', NULL, true)$q$, v_row.id), '22023') ->> 'code', 'invalid_request');
  PERFORM pg_temp.fails('an unknown product',
    $q$SELECT public.update_stock_product(gen_random_uuid(), gen_random_uuid(), 'x', '', NULL, true)$q$, 'P0002');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('nothing else changed',
    (SELECT (id, sku, metadata, created_at) = (v_row.id, v_row.sku, v_row.metadata, v_row.created_at) AND updated_at > v_row.updated_at
     FROM public.stock_products WHERE id = v_row.id), true);
  PERFORM pg_temp.eq('the metadata is there', v_row.metadata, '{"verified": true}'::jsonb);
  SELECT * INTO v_row FROM public.stock_products WHERE sku = 'RQ00003GT';
  v_place := (SELECT ctid::text FROM public.stock_products WHERE id = v_row.id);
  PERFORM pg_temp.act_as('super_admin');

  -- The same values again: no write, no record, same timestamp and version.
  v := public.update_stock_product('50000000-0000-4000-8000-000000000003', v_row.id, pg_temp.version_of('RQ00003GT'), ' Quemacocos nuevo ', '0012', true);
  PERFORM pg_temp.eq('unchanged', v ->> 'result', 'unchanged');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('unchanged row is not written', (SELECT p.ctid::text || p.updated_at FROM public.stock_products p WHERE id = v_row.id),
    v_place || v_row.updated_at);
  PERFORM pg_temp.eq('nor recorded', (SELECT count(*) FROM private.stock_product_changes
    WHERE request_id = '50000000-0000-4000-8000-000000000003'), 0::bigint);

  -- Any other change moves the version, metadata included.
  PERFORM pg_temp.act_as('super_admin');
  v_version := pg_temp.version_of('RQ00003GT');
  PERFORM pg_temp.owner();
  UPDATE public.stock_products SET metadata = metadata || '{"nota": "SECRETO"}' WHERE id = v_row.id;
  PERFORM pg_temp.act_as('super_admin');
  v_detail := pg_temp.refused('an edit after the owner changed the metadata',
    format($q$SELECT public.update_stock_product(gen_random_uuid(), %L, %L, 'Otro', NULL, true)$q$, v_row.id, v_version), '55000');
  PERFORM pg_temp.eq('metadata is not shown', v_detail::text ~ 'SECRETO|metadata', false);

  -- Deactivate and reactivate.
  v := public.set_stock_product_active('50000000-0000-4000-8000-000000000004', v_row.id, pg_temp.version_of('RQ00003GT'), false);
  PERFORM pg_temp.eq('deactivated', (v ->> 'result') || '/' || (v -> 'product' ->> 'active') || '/' || (v -> 'product' ->> 'barcode'), 'updated/false/0012');
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('gone from the inventory search', (SELECT count(*) FROM public.search_stock_products('RQ00003', 5)), 0::bigint);
  PERFORM pg_temp.fails('and from printing',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid())$q$, 'P0002');
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('again: unchanged', public.set_stock_product_active(gen_random_uuid(), v_row.id, pg_temp.version_of('RQ00003GT'), false) ->> 'result', 'unchanged');
  PERFORM pg_temp.eq('status not given', pg_temp.codes(pg_temp.refused('status not given',
    format('SELECT public.set_stock_product_active(gen_random_uuid(), %L, %L, NULL)', v_row.id, pg_temp.version_of('RQ00003GT')), '22023') -> 'errors'), 'active:required');
  PERFORM public.set_stock_product_active(gen_random_uuid(), v_row.id, pg_temp.version_of('RQ00003GT'), true);
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('pieces, history, racks and counts did not change', pg_temp.inventory(), v_inventory);

  -- The record: who, what, when; only the fields that changed.
  PERFORM pg_temp.eq('audit of the edit',
    (SELECT to_jsonb(c) - 'id' - 'changed_at' - 'actor_id' FROM private.stock_product_changes c WHERE request_id = '50000000-0000-4000-8000-000000000002'),
    '{"actor_email": "super_admin@example.test", "operation": "edit", "action": "update", "product_id": "10000000-0000-4000-8000-000000000001",
      "sku": "RQ00003GT", "request_id": "50000000-0000-4000-8000-000000000002", "preview_id": null,
      "changes": {"name": {"before": "Quemacocos de prueba", "after": "Quemacocos nuevo"}, "barcode": {"before": null, "after": "0012"}}}'::jsonb);
  PERFORM pg_temp.eq('audit actor and time',
    (SELECT actor_id = '00000000-0000-4000-8000-000000000001' AND changed_at BETWEEN now() AND clock_timestamp()
     FROM private.stock_product_changes WHERE request_id = '50000000-0000-4000-8000-000000000002'), true);
  PERFORM pg_temp.eq('audit operations', (SELECT string_agg(DISTINCT operation || ':' || action, ',' ORDER BY operation || ':' || action)
    FROM private.stock_product_changes), 'activate:update,create:create,deactivate:update,edit:update');
  PERFORM pg_temp.eq('no metadata in records or answers', (SELECT count(*) FROM private.stock_product_changes c, private.stock_product_requests r
    WHERE c::text ~ 'SECRETO|verified' OR r::text ~ 'SECRETO|verified'), 0::bigint);
END $$;

-- Batches ------------------------------------------------------------------------
DO $$
DECLARE
  v_rows jsonb;
  p jsonb;
  v jsonb;
  v_detail jsonb;
  v_catalog text;
  v_inventory constant text := pg_temp.inventory();
  v_old public.stock_products;
  bad record;
  confirm constant text := 'SELECT public.confirm_stock_product_batch(gen_random_uuid(), %L, %L)';
BEGIN
  v_catalog := pg_temp.catalog();
  SELECT * INTO v_old FROM public.stock_products WHERE sku = 'ABC-100';
  v_rows := jsonb_build_array(
    pg_temp.item(' abc-100 ', ' Alfanumérico nuevo ', '0001', true),     -- update, code keeps its spelling
    pg_temp.item('NEW-1', 'Nuevo', NULL, true),                           -- create
    pg_temp.item('123', 'Código numérico sin ceros', '', true),           -- unchanged
    pg_temp.item('000123', '', ' ', false));                              -- blank name, barcode cleared, deactivated
  PERFORM pg_temp.act_as('super_admin');
  p := public.preview_stock_product_batch(v_rows);
  PERFORM pg_temp.eq('valid preview', (p ->> 'valid')::boolean, true);
  PERFORM pg_temp.eq('totals', p -> 'totals',
    '{"rows": 4, "create": 1, "update": 2, "unchanged": 1, "invalid": 0, "activate": 0, "deactivate": 1, "clear_name": 1, "clear_barcode": 1}'::jsonb);
  PERFORM pg_temp.eq('row 1: before and after', (p -> 'rows' -> 0) - 'version',
    '{"row": 1, "action": "update", "product_id": "10000000-0000-4000-8000-000000000006", "sku": "ABC-100",
      "before": {"name": "Código alfanumérico", "barcode": null, "active": true},
      "after": {"name": "Alfanumérico nuevo", "barcode": "0001", "active": true}, "changes": ["name", "barcode"], "errors": []}'::jsonb);
  PERFORM pg_temp.eq('row 2: new', p -> 'rows' -> 1,
    '{"row": 2, "action": "create", "product_id": null, "version": null, "sku": "NEW-1", "before": null,
      "after": {"name": "Nuevo", "barcode": null, "active": true}, "changes": ["name", "barcode", "active"], "errors": []}'::jsonb);
  PERFORM pg_temp.eq('row 3: nothing', (p -> 'rows' -> 2 ->> 'action') || (p -> 'rows' -> 2 ->> 'changes'), 'unchanged[]');
  PERFORM pg_temp.eq('row 4: what is cleared', p -> 'rows' -> 3 -> 'changes', '["name", "barcode", "active"]'::jsonb);
  PERFORM pg_temp.eq('no metadata in a preview', p::text ~ 'metadata|verified|SECRETO', false);
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('a preview changes no product', pg_temp.catalog(), v_catalog);
  PERFORM pg_temp.eq('nor records a change', (SELECT count(*) FROM private.stock_product_changes WHERE operation = 'import'), 0::bigint);

  -- Who and what may confirm it.
  PERFORM pg_temp.act_as('viewer');
  v_detail := pg_temp.refused('another manager', format(confirm, p ->> 'preview_id', p ->> 'digest'), '55000');
  PERFORM pg_temp.eq('another person''s preview does not exist for them', v_detail, '{"code": "preview_unavailable"}'::jsonb);
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('an unknown preview', pg_temp.refused('unknown', format(confirm, gen_random_uuid(), p ->> 'digest'), '55000'), '{"code": "preview_unavailable"}'::jsonb);
  PERFORM pg_temp.eq('other rows than those shown', pg_temp.refused('digest', format(confirm, p ->> 'preview_id', repeat('0', 64)), '55000') ->> 'code', 'preview_mismatch');
  PERFORM pg_temp.eq('no digest', pg_temp.refused('no digest', format(confirm, p ->> 'preview_id', NULL), '22023') ->> 'code', 'invalid_request');

  -- Permission lost after the preview.
  PERFORM pg_temp.owner();
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT '00000000-0000-4000-8000-000000000001', id, false FROM public.permissions WHERE app = 'stock' AND action = 'manage' AND resource = 'products';
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.fails('permission lost after the preview', format(confirm, p ->> 'preview_id', p ->> 'digest'), '42501');
  PERFORM pg_temp.owner();
  DELETE FROM public.user_permissions WHERE user_id = '00000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.eq('nothing was applied by any refusal', pg_temp.catalog(), v_catalog);

  -- Confirm, and again with the same request.
  PERFORM pg_temp.act_as('super_admin');
  v := public.confirm_stock_product_batch('60000000-0000-4000-8000-000000000001', (p ->> 'preview_id')::uuid, p ->> 'digest');
  PERFORM pg_temp.eq('applied', (v ->> 'result') || (v -> 'totals')::text, 'applied' || (p -> 'totals')::text);
  PERFORM pg_temp.owner();
  v_catalog := pg_temp.catalog();
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('confirmed twice: the same answer',
    public.confirm_stock_product_batch('60000000-0000-4000-8000-000000000001', (p ->> 'preview_id')::uuid, p ->> 'digest'), v);
  PERFORM pg_temp.eq('a used preview', pg_temp.refused('used', format(confirm, p ->> 'preview_id', p ->> 'digest'), '55000') ->> 'code', 'preview_unavailable');
  PERFORM pg_temp.eq('the request for another preview', pg_temp.refused('reused',
    format($q$SELECT public.confirm_stock_product_batch('60000000-0000-4000-8000-000000000001', %L, 'x')$q$, gen_random_uuid()), '55000') ->> 'code', 'request_reused');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('nothing written twice', pg_temp.catalog(), v_catalog);
  PERFORM pg_temp.eq('one record per changed product', (SELECT string_agg(sku || ':' || action, ',' ORDER BY sku COLLATE "C") FROM private.stock_product_changes
    WHERE request_id = '60000000-0000-4000-8000-000000000001' AND preview_id = (p ->> 'preview_id')::uuid AND operation = 'import'),
    '000123:update,ABC-100:update,NEW-1:create');
  PERFORM pg_temp.eq('code, id, metadata and creation stay', (SELECT (id, sku, metadata, created_at) = (v_old.id, v_old.sku, v_old.metadata, v_old.created_at)
    FROM public.stock_products WHERE id = v_old.id), true);
  PERFORM pg_temp.eq('pieces keep their code and place', pg_temp.inventory(), v_inventory);

  -- The same file again: every row unchanged, no timestamp moves.
  PERFORM pg_temp.act_as('super_admin');
  p := public.preview_stock_product_batch(v_rows);
  PERFORM pg_temp.eq('the same file changes nothing', (p -> 'totals' ->> 'unchanged')::integer, 4);
  PERFORM pg_temp.eq('and confirming it is harmless',
    public.confirm_stock_product_batch(gen_random_uuid(), (p ->> 'preview_id')::uuid, p ->> 'digest') ->> 'result', 'unchanged');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('really nothing', pg_temp.catalog(), v_catalog);

  -- Malformed rows: every problem of every row, and no preview to confirm.
  v_rows := jsonb_build_array(
    '"text"'::jsonb,
    '{"sku": 123, "name": "x", "barcode": null, "active": true}'::jsonb,
    '{"sku": "M-1", "name": 5, "barcode": 750, "active": "true"}'::jsonb,
    '{"sku": "M-2"}'::jsonb,
    '{"sku": "M-3", "name": "", "barcode": "", "active": null}'::jsonb,
    '{"sku": "M-4", "name": "", "barcode": "", "active": true, "metadata": {}}'::jsonb,
    pg_temp.item('dup-1', '', NULL, true), pg_temp.item(' DUP-1', '', NULL, true),
    pg_temp.item('B-1', '', '555', true), pg_temp.item('B-2', '', ' 555 ', true),
    pg_temp.item('B-3', '', '0012', true),
    pg_temp.item('OK-1', '', NULL, true));
  PERFORM pg_temp.act_as('super_admin');
  p := public.preview_stock_product_batch(v_rows);
  PERFORM pg_temp.eq('not valid', (p ->> 'valid') || coalesce(p ->> 'preview_id', '-') || coalesce(p ->> 'digest', '-'), 'false--');
  PERFORM pg_temp.eq('errors by row', (SELECT string_agg((r ->> 'row') || '=' || pg_temp.codes(r -> 'errors'), ' ' ORDER BY (r ->> 'row')::integer)
    FROM jsonb_array_elements(p -> 'rows') r WHERE r ->> 'action' = 'invalid'),
    '1=row:not_an_object 2=sku:not_text 3=active:not_boolean,barcode:not_text,name:not_text 4=active:required,barcode:required,name:required '
    || '5=active:required 6=metadata:unexpected 7=sku:duplicate_in_batch 8=sku:duplicate_in_batch '
    || '9=barcode:duplicate_in_batch 10=barcode:duplicate_in_batch 11=barcode:taken');
  PERFORM pg_temp.eq('a duplicate names the first row', (p -> 'rows' -> 7 -> 'errors' -> 0 ->> 'first_row')::integer, 7);
  PERFORM pg_temp.eq('a taken barcode names its product', p -> 'rows' -> 10 -> 'errors' -> 0 ->> 'sku', 'RQ00003GT');
  PERFORM pg_temp.eq('totals count invalid rows', (p -> 'totals' ->> 'invalid') || '/' || (p -> 'totals' ->> 'create'), '11/1');
  FOR bad IN SELECT * FROM (VALUES
    ('an object', '{}'::jsonb, 'not_an_array'), ('null', NULL, 'not_an_array'), ('nothing', '[]'::jsonb, 'empty'),
    ('1001 rows', (SELECT jsonb_agg(pg_temp.item('R-' || i, '', NULL, true)) FROM generate_series(1, 1001) i), 'too_many_rows'),
    ('2 MB', jsonb_build_array(pg_temp.item('R-1', repeat('x', 2000001), NULL, true)), 'too_large')
  ) AS x(label, given, code) LOOP
    PERFORM pg_temp.eq(bad.label, pg_temp.codes(pg_temp.refused(bad.label,
      format('SELECT public.preview_stock_product_batch(%L)', bad.given), '22023') -> 'errors'), 'rows:' || bad.code);
  END LOOP;

  -- Barcodes that move between products of the same batch: swap and chain.
  p := public.preview_stock_product_batch(jsonb_build_array(
    pg_temp.item('RQ00003GT', 'A', '0001', true), pg_temp.item('ABC-100', 'B', '0012', true), pg_temp.item('NEW-1', 'C', NULL, true)));
  PERFORM pg_temp.eq('barcode swap', public.confirm_stock_product_batch(gen_random_uuid(), (p ->> 'preview_id')::uuid, p ->> 'digest') ->> 'result', 'applied');
  p := public.preview_stock_product_batch(jsonb_build_array(
    pg_temp.item('NEW-2', '', '0001', true), pg_temp.item('RQ00003GT', 'A', NULL, true)));
  PERFORM pg_temp.eq('a barcode released in the batch', public.confirm_stock_product_batch(gen_random_uuid(), (p ->> 'preview_id')::uuid, p ->> 'digest') ->> 'result', 'applied');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('barcodes after both', (SELECT string_agg(sku || '=' || barcode, ',' ORDER BY sku) FROM public.stock_products
    WHERE barcode IN ('0001', '0012')), 'ABC-100=0012,NEW-2=0001');
END $$;

-- A preview is only good for the state it was made from ----------------------------
DO $$
DECLARE
  p jsonb;
  v_changes bigint;
  case_ record;
BEGIN
  FOR case_ IN SELECT * FROM (VALUES
    ('a product of the batch was edited', $q$SELECT private.stock_put_product('UND_1', 'otro', true)$q$),
    ('a new code was taken', $q$SELECT private.stock_put_product('stale-1', 'llegó antes')$q$),
    ('a new barcode was taken', $q$SELECT private.stock_put_product('STALE-9', '', true, '777001')$q$),
    ('a product of the batch was deleted', $q$DELETE FROM public.stock_products WHERE sku = 'UND_1'$q$),
    ('the metadata of a product changed', $q$UPDATE public.stock_products SET metadata = '{"x": 1}' WHERE sku = 'UND_1'$q$),
    ('the installation was upgraded', $q$UPDATE private.stock_module_state SET updated_at = clock_timestamp()$q$)
  ) AS x(label, change) LOOP
    PERFORM private.stock_put_product('UND_1', 'Código con guion bajo');
    DELETE FROM public.stock_products WHERE upper(sku) LIKE 'STALE-%';
    PERFORM pg_temp.act_as('super_admin');
    p := public.preview_stock_product_batch(jsonb_build_array(
      pg_temp.item('UND_1', 'Editado', NULL, true), pg_temp.item('STALE-1', '', '777001', true)));
    PERFORM pg_temp.eq(case_.label || ': preview', (p ->> 'valid')::boolean, true);
    PERFORM pg_temp.owner();
    EXECUTE case_.change;
    v_changes := (SELECT count(*) FROM private.stock_product_changes);
    PERFORM pg_temp.act_as('super_admin');
    PERFORM pg_temp.eq(case_.label, pg_temp.refused(case_.label,
      format('SELECT public.confirm_stock_product_batch(gen_random_uuid(), %L, %L)', p ->> 'preview_id', p ->> 'digest'), '55000') ->> 'code', 'preview_stale');
    PERFORM pg_temp.owner();
    PERFORM pg_temp.eq(case_.label || ': nothing written', (SELECT count(*) FROM private.stock_product_changes), v_changes);
  END LOOP;

  -- A change elsewhere in the catalog does not matter.
  PERFORM private.stock_put_product('UND_1', 'Código con guion bajo');
  DELETE FROM public.stock_products WHERE upper(sku) LIKE 'STALE-%';
  PERFORM pg_temp.act_as('super_admin');
  p := public.preview_stock_product_batch(jsonb_build_array(pg_temp.item('UND_1', 'Editado', NULL, true)));
  PERFORM pg_temp.owner();
  PERFORM private.stock_put_product('OTHER-1', 'sin relación');
  -- Expired: refused, and removed by the next preview.
  UPDATE private.stock_product_previews SET expires_at = clock_timestamp() - interval '1 second' WHERE id = (p ->> 'preview_id')::uuid;
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('expired', pg_temp.refused('expired',
    format('SELECT public.confirm_stock_product_batch(gen_random_uuid(), %L, %L)', p ->> 'preview_id', p ->> 'digest'), '55000') ->> 'code', 'preview_unavailable');
  PERFORM pg_temp.owner();
  UPDATE private.stock_product_previews SET expires_at = clock_timestamp() + interval '1 minute' WHERE id = (p ->> 'preview_id')::uuid;
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('an unrelated product changed: still good',
    public.confirm_stock_product_batch(gen_random_uuid(), (p ->> 'preview_id')::uuid, p ->> 'digest') ->> 'result', 'applied');

  -- Kept: only this many per person, for this long.
  FOR i IN 1 .. 8 LOOP
    PERFORM public.preview_stock_product_batch(jsonb_build_array(pg_temp.item('KEEP-' || i, '', NULL, true)));
  END LOOP;
  PERFORM pg_temp.act_as('viewer');
  PERFORM public.preview_stock_product_batch(jsonb_build_array(pg_temp.item('KEEP-V', '', NULL, true)));
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('five previews per person', (SELECT string_agg(n::text, ',' ORDER BY n) FROM (
    SELECT count(*) n FROM private.stock_product_previews GROUP BY actor_id) x), '1,5');
  PERFORM pg_temp.eq('for half an hour', (SELECT bool_and(expires_at - created_at = interval '30 minutes') FROM private.stock_product_previews
    WHERE created_at >= now() AND expires_at > clock_timestamp() + interval '25 minutes'), true);
  UPDATE private.stock_product_previews SET expires_at = clock_timestamp() - interval '1 second';
  PERFORM pg_temp.act_as('viewer');
  PERFORM public.preview_stock_product_batch(jsonb_build_array(pg_temp.item('KEEP-V', '', NULL, true)));
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('expired previews of everyone are removed', (SELECT count(*) FROM private.stock_product_previews), 1::bigint);
END $$;

-- An error in the last write undoes the whole batch --------------------------------
CREATE FUNCTION pg_temp.late_error() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sku = 'LATE-3' THEN RAISE EXCEPTION 'late failure' USING ERRCODE = 'XX000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER late_error AFTER INSERT ON private.stock_product_changes FOR EACH ROW EXECUTE FUNCTION pg_temp.late_error();
DO $$
DECLARE
  p jsonb;
  v_before text;
  v_changes bigint := (SELECT count(*) FROM private.stock_product_changes);
BEGIN
  v_before := pg_temp.catalog();
  PERFORM pg_temp.act_as('super_admin');
  p := public.preview_stock_product_batch(jsonb_build_array(pg_temp.item('RS00170GT', 'Cambiado', '1', false),
    pg_temp.item('LATE-1', '', NULL, true), pg_temp.item('LATE-2', '', NULL, true), pg_temp.item('LATE-3', '', NULL, true)));
  PERFORM pg_temp.fails('late failure', format($q$SELECT public.confirm_stock_product_batch('70000000-0000-4000-8000-000000000001', %L, %L)$q$,
    p ->> 'preview_id', p ->> 'digest'), 'XX000');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('no product changed', pg_temp.catalog(), v_before);
  PERFORM pg_temp.eq('nothing recorded', (SELECT count(*) FROM private.stock_product_changes), v_changes);
  PERFORM pg_temp.eq('the request is still free', (SELECT count(*) FROM private.stock_product_requests WHERE request_id = '70000000-0000-4000-8000-000000000001'), 0::bigint);
  DROP TRIGGER late_error ON private.stock_product_changes;
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('and the same request works afterwards', public.confirm_stock_product_batch('70000000-0000-4000-8000-000000000001',
    (p ->> 'preview_id')::uuid, p ->> 'digest') ->> 'result', 'applied');
  PERFORM pg_temp.owner();
END $$;

-- The largest batch, within the 8 seconds the API gives a signed-in person ---------
DO $$
DECLARE
  p jsonb;
  v_rows jsonb := (SELECT jsonb_agg(pg_temp.item('MAX-' || lpad(i::text, 4, '0'), repeat('ñ', 300), 'B' || lpad(i::text, 60, '0'), i % 2 = 0)) FROM generate_series(1, 1000) i);
  v_start timestamptz := clock_timestamp();
BEGIN
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('the limit in capabilities', (public.stock_product_admin_capabilities() -> 'limits' ->> 'max_rows')::integer, 1000);
  p := public.preview_stock_product_batch(v_rows);
  PERFORM public.confirm_stock_product_batch(gen_random_uuid(), (p ->> 'preview_id')::uuid, p ->> 'digest');
  p := public.preview_stock_product_batch((SELECT jsonb_agg(r || '{"name": "x", "barcode": null}') FROM jsonb_array_elements(v_rows) r));
  PERFORM pg_temp.eq('1000 updates', (p -> 'totals' ->> 'update')::integer, 1000);
  PERFORM public.confirm_stock_product_batch(gen_random_uuid(), (p ->> 'preview_id')::uuid, p ->> 'digest');
  PERFORM pg_temp.eq('four calls with 1000 rows take under 8 s', clock_timestamp() - v_start < interval '8 seconds', true);
  PERFORM pg_temp.owner();
END $$;

-- An installation record that does not match its product source --------------------
DO $$
DECLARE
  damage record;
BEGIN
  FOR damage IN SELECT * FROM (VALUES
    ('no installation record', 'DELETE FROM private.stock_module_state', 'inconsistent'),
    ('recorded as rhino', $q$UPDATE private.stock_module_state SET product_source = 'rhino'$q$, 'unsupported'),
    ('no product table', 'ALTER TABLE public.stock_products RENAME TO stock_products_gone', 'inconsistent'),
    ('another product interface', $q$CREATE OR REPLACE FUNCTION private.stock_product(p_id uuid)
       RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb) LANGUAGE sql STABLE SET search_path = ''
       AS 'SELECT NULL::uuid, NULL::text, NULL::text, true, NULL::text, NULL::jsonb'$q$, 'inconsistent'),
    ('no record table', 'DROP TABLE private.stock_product_changes', 'inconsistent'),
    ('no module state', 'DROP TABLE private.stock_module_state', 'unsupported')
  ) AS x(label, change, reason) LOOP
    BEGIN
      EXECUTE damage.change;
      PERFORM pg_temp.act_as('super_admin');
      PERFORM pg_temp.eq(damage.label || ': capabilities', (SELECT (c ->> 'supported') || (c ->> 'can_manage') || (c ->> 'reason')
        FROM public.stock_product_admin_capabilities() c), 'falsefalse' || damage.reason);
      PERFORM pg_temp.eq(damage.label || ': list', pg_temp.refused(damage.label, $q$SELECT public.list_stock_products(NULL, 'all', NULL, 5)$q$, '55000'),
        jsonb_build_object('code', damage.reason));
      PERFORM pg_temp.eq(damage.label || ': create', pg_temp.refused(damage.label,
        $q$SELECT public.create_stock_product(gen_random_uuid(), 'N-9', '', NULL, true)$q$, '55000'), jsonb_build_object('code', damage.reason));
      PERFORM pg_temp.owner();
      RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ001';
    EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
    END;
  END LOOP;
END $$;

ROLLBACK;

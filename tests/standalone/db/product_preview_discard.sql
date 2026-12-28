-- Cancelling an import review and cleaning up expired ones in a standalone
-- installation (20261228000001): who may, what it leaves, what it never
-- touches. docs/platform/phase-3-fixes-handoff.md is the contract. Two
-- sessions at once are in tests/standalone/product-concurrency.sh. Seeded
-- installation. Rolls back.
BEGIN;

\ir ../../db/helpers.sql

-- Runs a statement that must fail with this SQLSTATE; returns the code in its DETAIL.
CREATE FUNCTION pg_temp.refused(label text, statement text, want text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    IF SQLSTATE <> want THEN
      RAISE EXCEPTION 'FAIL %: got % (%), want %', label, SQLSTATE, SQLERRM, want;
    END IF;
    RETURN coalesce(nullif(v_detail, '')::jsonb ->> 'code', '-');
  END;
  RAISE EXCEPTION 'FAIL %: succeeded, want %', label, want;
END $$;
-- Reviews one new product as the signed-in person.
CREATE FUNCTION pg_temp.review(sku text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.preview_stock_product_batch(jsonb_build_array(
    jsonb_build_object('sku', sku, 'name', 'Secreto', 'barcode', NULL, 'active', true)));
$$;
CREATE FUNCTION pg_temp.confirming(p jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.confirm_stock_product_batch(gen_random_uuid(), %L, %L)', p ->> 'preview_id', p ->> 'digest');
$$;
CREATE FUNCTION pg_temp.discarding(p jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.discard_stock_product_preview(%L)', p ->> 'preview_id');
$$;
-- What no cancellation and no cleanup may change: products, their record and the answers given.
CREATE FUNCTION pg_temp.history() RETURNS text LANGUAGE sql AS $$
  SELECT md5(concat(
    (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM public.stock_products x),
    (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY id) FROM private.stock_product_changes x),
    (SELECT string_agg(to_jsonb(x)::text, ',' ORDER BY request_id) FROM private.stock_product_requests x)));
$$;
CREATE FUNCTION pg_temp.live() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(rows -> 0 ->> 'sku', ',' ORDER BY rows -> 0 ->> 'sku'), '')
  FROM private.stock_product_previews WHERE expires_at > clock_timestamp();
$$;

-- The viewer manages products by an individual grant; the admin has a denial.
INSERT INTO public.user_permissions (user_id, permission_id, granted)
SELECT u.id, p.id, u.email = 'viewer@example.test' FROM auth.users u, public.permissions p
WHERE u.email IN ('viewer@example.test', 'admin@example.test')
  AND p.app = 'stock' AND p.action = 'manage' AND p.resource = 'products';

DO $$
DECLARE
  who text;
  p jsonb;
  q jsonb;
  r jsonb;
  v jsonb;
  v_history text;
  v_row text;
BEGIN
  PERFORM pg_temp.act_as('super_admin');
  p := pg_temp.review('CANCEL-1');
  PERFORM pg_temp.owner();
  v_history := pg_temp.history();
  v_row := (SELECT to_jsonb(x)::text FROM private.stock_product_previews x WHERE id = (p ->> 'preview_id')::uuid);

  -- Who may not: without the permission, denied, signed out, or straight at the private side.
  FOREACH who IN ARRAY ARRAY['admin', 'editor', 'quality_assurance', 'approver', 'norole', 'nobody'] LOOP
    PERFORM pg_temp.act_as(who);
    PERFORM pg_temp.fails(who || ' discards', pg_temp.discarding(p), '42501');
    PERFORM pg_temp.fails(who || ' cleans up', 'SELECT private.stock_purge_product_previews()', '42501');
  END LOOP;
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.fails('the private function', format('SELECT private.stock_product_admin_discard(%L)', p ->> 'preview_id'), '42501');
  PERFORM pg_temp.fails('the cleanup', 'SELECT private.stock_purge_product_previews()', '42501');
  PERFORM pg_temp.owner();
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.fails('service_role discards', pg_temp.discarding(p), '42501');
  PERFORM pg_temp.fails('service_role cleans up', 'SELECT private.stock_purge_product_previews()', '42501');
  PERFORM pg_temp.owner();

  -- Another manager: the same answer as for one that never existed, and nothing changes.
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('another person''s preview', pg_temp.refused('foreign', pg_temp.discarding(p), '55000'), 'preview_unavailable');
  PERFORM pg_temp.eq('an unknown preview', pg_temp.refused('unknown',
    'SELECT public.discard_stock_product_preview(gen_random_uuid())', '55000'), 'preview_unavailable');
  PERFORM pg_temp.eq('no preview', pg_temp.refused('null', 'SELECT public.discard_stock_product_preview(NULL)', '22023'), 'invalid_request');

  -- Permission lost after the review.
  PERFORM pg_temp.owner();
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT '00000000-0000-4000-8000-000000000001', id, false FROM public.permissions WHERE app = 'stock' AND action = 'manage' AND resource = 'products';
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.fails('permission lost after the review', pg_temp.discarding(p), '42501');
  PERFORM pg_temp.owner();
  DELETE FROM public.user_permissions WHERE user_id = '00000000-0000-4000-8000-000000000001';

  -- An installation that says it is something else.
  UPDATE private.stock_module_state SET product_source = 'rhino';
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('another product source', pg_temp.refused('rhino', pg_temp.discarding(p), '55000'), 'unsupported');
  PERFORM pg_temp.owner();
  UPDATE private.stock_module_state SET product_source = 'standalone';
  PERFORM pg_temp.eq('no refusal touched the preview',
    (SELECT to_jsonb(x)::text FROM private.stock_product_previews x WHERE id = (p ->> 'preview_id')::uuid), v_row);

  -- Discarded: refused from then on, and its rows are gone at once.
  PERFORM pg_temp.act_as('super_admin');
  q := pg_temp.review('KEEP-1');
  PERFORM pg_temp.eq('discarded', public.discard_stock_product_preview((p ->> 'preview_id')::uuid), '{"result": "discarded"}'::jsonb);
  PERFORM pg_temp.eq('confirming it', pg_temp.refused('cancelled', pg_temp.confirming(p), '55000'), 'preview_unavailable');
  PERFORM pg_temp.eq('discarded again: the same answer',
    public.discard_stock_product_preview((p ->> 'preview_id')::uuid), '{"result": "discarded"}'::jsonb);
  PERFORM pg_temp.eq('confirming it still', pg_temp.refused('cancelled', pg_temp.confirming(p), '55000'), 'preview_unavailable');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('what is left of it', (SELECT rows::text || (expires_at = created_at) FROM private.stock_product_previews
    WHERE id = (p ->> 'preview_id')::uuid), '[]true');
  PERFORM pg_temp.eq('no product, no record, no answer', pg_temp.history(), v_history);
  PERFORM pg_temp.eq('the other review stays', pg_temp.live(), 'KEEP-1');

  -- The next review cleans it, and keeps the live one.
  PERFORM pg_temp.act_as('super_admin');
  r := pg_temp.review('KEEP-2');
  PERFORM pg_temp.eq('once it is cleaned up there is nothing to discard',
    pg_temp.refused('gone', pg_temp.discarding(p), '55000'), 'preview_unavailable');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('both live reviews', pg_temp.live(), 'KEEP-1,KEEP-2');

  -- Too late: imported. Its receipt, and nothing undone.
  PERFORM pg_temp.act_as('super_admin');
  v := public.confirm_stock_product_batch('70000000-0000-4000-8000-000000000001', (q ->> 'preview_id')::uuid, q ->> 'digest');
  PERFORM pg_temp.owner();
  UPDATE public.stock_products SET name = 'Después' WHERE sku = 'KEEP-1';
  v_history := pg_temp.history();
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('already imported', public.discard_stock_product_preview((q ->> 'preview_id')::uuid),
    jsonb_build_object('result', 'confirmed', 'request_id', '70000000-0000-4000-8000-000000000001', 'answer', v));
  PERFORM pg_temp.eq('and again', public.discard_stock_product_preview((q ->> 'preview_id')::uuid) -> 'answer', v);
  PERFORM pg_temp.eq('the first request still has its answer', public.confirm_stock_product_batch(
    '70000000-0000-4000-8000-000000000001', (q ->> 'preview_id')::uuid, q ->> 'digest'), v);
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('another person learns nothing of it', pg_temp.refused('foreign import', pg_temp.discarding(q), '55000'), 'preview_unavailable');
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('nothing undone', pg_temp.history(), v_history);

  -- Confirmed without a change: nothing was imported, so there is nothing to show.
  PERFORM pg_temp.act_as('super_admin');
  p := public.preview_stock_product_batch('[{"sku": "KEEP-1", "name": "Después", "barcode": null, "active": true}]');
  PERFORM pg_temp.eq('unchanged', public.confirm_stock_product_batch(gen_random_uuid(), (p ->> 'preview_id')::uuid, p ->> 'digest') ->> 'result', 'unchanged');
  PERFORM pg_temp.eq('discarding it', pg_temp.refused('unchanged', pg_temp.discarding(p), '55000'), 'preview_unavailable');

  -- Expired by itself: discarding it is as good.
  PERFORM pg_temp.owner();
  UPDATE private.stock_product_previews SET created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour'
  WHERE id = (r ->> 'preview_id')::uuid;
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('expired', public.discard_stock_product_preview((r ->> 'preview_id')::uuid) ->> 'result', 'discarded');
  PERFORM pg_temp.eq('confirming it', pg_temp.refused('expired', pg_temp.confirming(r), '55000'), 'preview_unavailable');
END $$;

-- Cleanup, with nobody importing anything ------------------------------------------
DO $$
DECLARE
  p jsonb;
  v_history text;
  bad integer;
BEGIN
  PERFORM pg_temp.owner();
  DELETE FROM private.stock_product_previews;
  PERFORM pg_temp.act_as('super_admin');
  p := pg_temp.review('LIVE-1');
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.review('LIVE-2');
  PERFORM pg_temp.owner();
  INSERT INTO private.stock_product_previews (actor_id, rows, digest, created_at, expires_at)
  SELECT gen_random_uuid(), '[{"sku": "OLD"}]', 'n' || n, now() - interval '1 day', now() - make_interval(mins => n)
  FROM generate_series(1, 7) n;
  v_history := pg_temp.history();

  PERFORM pg_temp.eq('at most what it is told', private.stock_purge_product_previews(3), 3);
  PERFORM pg_temp.eq('the oldest first', (SELECT string_agg(digest, ',' ORDER BY digest) FROM private.stock_product_previews WHERE digest ~ '^n[0-9]$'), 'n1,n2,n3,n4');
  PERFORM pg_temp.eq('the rest', private.stock_purge_product_previews(), 4);
  PERFORM pg_temp.eq('nothing left to do', private.stock_purge_product_previews(), 0);
  PERFORM pg_temp.eq('live reviews stay', pg_temp.live(), 'LIVE-1,LIVE-2');
  FOREACH bad IN ARRAY ARRAY[0, -1, 10001, NULL] LOOP
    PERFORM pg_temp.fails('a limit of ' || coalesce(bad::text, 'null'), format('SELECT private.stock_purge_product_previews(%s)', coalesce(bad::text, 'NULL')), '22023');
  END LOOP;

  PERFORM pg_temp.act_as('super_admin');
  PERFORM public.discard_stock_product_preview((p ->> 'preview_id')::uuid);
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('a cancelled one goes with the next cleanup', private.stock_purge_product_previews(), 1);
  PERFORM pg_temp.eq('and only that one', pg_temp.live() || (SELECT count(*) FROM private.stock_product_previews), 'LIVE-21');
  PERFORM pg_temp.eq('products, record and answers stay', pg_temp.history(), v_history);
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.eq('confirming it', pg_temp.refused('cleaned', pg_temp.confirming(p), '55000'), 'preview_unavailable');
END $$;

ROLLBACK;

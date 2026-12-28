-- Product administration (Phase 3A): the database side of managing and
-- importing the products of a standalone installation. Contract for the app:
-- docs/platform/phase-3a-handoff.md.
--
-- Everywhere: seven functions for signed-in people, the check of what this
-- installation supports, and the shared limits. Where products belong to
-- Rhino Code (the Rhino database, or a module installation with the rhino
-- source) they answer "unsupported" and refuse everyone, administrators
-- included; nothing else is added there: no table, no permission, and no need
-- for the module's installation record or Access's registration API.
--
-- Only in a standalone installation (private.stock_module_state says so and
-- public.stock_products exists): the private functions that read and write
-- products, three private tables (previews, answered requests, record of
-- changes), and the permission stock.manage.products, registered through
-- Access. Its default roles are granted only if it is created here; a
-- permission, grant or denial that already exists is left as it is.
--
-- Rules:
--   * Every call checks the signed-in person's permission again, and every
--     write checks it once more after it has the lock.
--   * One validation (private.stock_product_plan) and one writer
--     (private.stock_product_apply) for single changes and batches.
--   * Writers take one lock, SHARE ROW EXCLUSIVE on public.stock_products,
--     before they look at anything: administrators, the owner's
--     private.stock_put_product and hand-written SQL all wait for each other,
--     in one order. Reading, printing and scanning do not wait.
--   * Codes never change, nothing is deleted, metadata is never touched or
--     shown, and a row whose values are the same is not written.
--
-- Apply by hand in the Supabase SQL editor (Rhino) or with scripts/stock-db.sh
-- install (module installations). Never with `supabase db push`.
-- Applied in Rhino production on 2026-12-28, at the owner's request with
-- `supabase db query --file` (the same SQL, not db push); production's Stock
-- catalog matched the replay before (218 facts) and after (235).
--
-- Undo in the Rhino database (tests/standalone/pathb-undo.sh runs it):
--   DROP FUNCTION public.confirm_stock_product_batch(uuid, uuid, text);
--   DROP FUNCTION public.preview_stock_product_batch(jsonb);
--   DROP FUNCTION public.set_stock_product_active(uuid, uuid, text, boolean);
--   DROP FUNCTION public.update_stock_product(uuid, uuid, text, text, text, boolean);
--   DROP FUNCTION public.create_stock_product(uuid, text, text, text, boolean);
--   DROP FUNCTION public.list_stock_products(text, text, text, integer);
--   DROP FUNCTION public.stock_product_admin_capabilities();
--   DROP FUNCTION private.stock_check_product_admin();
--   DROP FUNCTION private.stock_product_admin_state();
--   DROP FUNCTION private.stock_product_admin_limits();
-- A module installation is never undone by hand (its ledgers record this
-- file): to stop product administration, deny or remove the permission in
-- Access, or ship a newer migration.
BEGIN;

-- Every installation ---------------------------------------------------------------

-- The limits, once: these functions, the screens and the importer use them.
-- 1000 rows is what one person can review, and what one transaction writes
-- well inside the 8 seconds the API allows; preview_minutes and previews
-- bound what is kept.
CREATE FUNCTION private.stock_product_admin_limits() RETURNS jsonb
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object('max_rows', 1000, 'max_bytes', 2000000, 'preview_minutes', 30,
    'previews', 5, 'page_size', 100, 'query_length', 100, 'sku_length', 64, 'name_length', 300, 'barcode_length', 64);
$$;

-- supported     a standalone installation with everything this file adds
-- unsupported   products belong to another source, or no module installation
-- inconsistent  the installation record and the objects do not agree
CREATE FUNCTION private.stock_product_admin_state() RETURNS text
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
DECLARE
  v_source text;
BEGIN
  IF pg_catalog.to_regclass('private.stock_module_state') IS NULL THEN
    RETURN 'unsupported';
  END IF;
  SELECT s.product_source INTO v_source FROM private.stock_module_state s WHERE s.module = 'stock';
  IF v_source IS NULL THEN
    RETURN 'inconsistent';
  ELSIF v_source <> 'standalone' THEN
    RETURN 'unsupported';
  END IF;
  IF pg_catalog.to_regclass('public.stock_products') IS NULL
     OR pg_catalog.to_regclass('private.stock_product_previews') IS NULL
     OR pg_catalog.to_regclass('private.stock_product_requests') IS NULL
     OR pg_catalog.to_regclass('private.stock_product_changes') IS NULL
     OR pg_catalog.to_regprocedure('private.stock_product_admin_list(text,text,text,integer)') IS NULL
     OR pg_catalog.to_regprocedure('private.stock_product_admin_save(text,uuid,uuid,text,jsonb)') IS NULL
     OR pg_catalog.to_regprocedure('private.stock_product_admin_preview(jsonb)') IS NULL
     OR pg_catalog.to_regprocedure('private.stock_product_admin_confirm(uuid,uuid,text)') IS NULL
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_proc f
                    WHERE f.oid = pg_catalog.to_regprocedure('private.stock_product(uuid)')
                      AND f.prosrc LIKE '%public.stock_products%') THEN
    RETURN 'inconsistent';
  END IF;
  RETURN 'supported';
END;
$$;

-- Signed in, in an installation that administers its own products. The
-- permission itself is private.stock_actor('manage', 'products').
CREATE FUNCTION private.stock_check_product_admin() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
DECLARE
  v_state constant text := private.stock_product_admin_state();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to manage products' USING ERRCODE = '42501';
  END IF;
  IF v_state <> 'supported' THEN
    RAISE EXCEPTION 'This installation does not manage products here'
      USING ERRCODE = '55000', DETAIL = pg_catalog.jsonb_build_object('code', v_state)::text;
  END IF;
END;
$$;

-- What the signed-in person can do here. Names no product.
CREATE FUNCTION public.stock_product_admin_capabilities() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_state constant text := private.stock_product_admin_state();
  v_allowed boolean;
BEGIN
  IF NOT (auth.uid() IS NOT NULL) THEN
    RAISE EXCEPTION 'Sign in to manage products' USING ERRCODE = '42501';
  END IF;
  v_allowed := v_state = 'supported' AND (auth.jwt() ->> 'email') IS NOT NULL
    AND public.user_has_permission('stock', 'manage', 'products');
  RETURN pg_catalog.jsonb_build_object(
    'contract', 1,
    'supported', v_state = 'supported',
    'can_manage', v_allowed,
    'reason', CASE WHEN v_state <> 'supported' THEN v_state WHEN NOT v_allowed THEN 'permission' END,
    'limits', private.stock_product_admin_limits());
END;
$$;

CREATE FUNCTION public.list_stock_products(p_query text, p_status text, p_after text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.stock_check_product_admin();
  PERFORM private.stock_actor('manage', 'products');
  RETURN private.stock_product_admin_list(p_query, p_status, p_after, p_limit);
END;
$$;

CREATE FUNCTION public.create_stock_product(p_request_id uuid, p_sku text, p_name text, p_barcode text, p_active boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.stock_check_product_admin();
  PERFORM private.stock_actor('manage', 'products');
  RETURN private.stock_product_admin_save('create', p_request_id, NULL, NULL,
    pg_catalog.jsonb_build_object('sku', p_sku, 'name', p_name, 'barcode', p_barcode, 'active', p_active));
END;
$$;

CREATE FUNCTION public.update_stock_product(p_request_id uuid, p_product_id uuid, p_version text, p_name text,
  p_barcode text, p_active boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.stock_check_product_admin();
  PERFORM private.stock_actor('manage', 'products');
  RETURN private.stock_product_admin_save('edit', p_request_id, p_product_id, p_version,
    pg_catalog.jsonb_build_object('name', p_name, 'barcode', p_barcode, 'active', p_active));
END;
$$;

CREATE FUNCTION public.set_stock_product_active(p_request_id uuid, p_product_id uuid, p_version text, p_active boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.stock_check_product_admin();
  PERFORM private.stock_actor('manage', 'products');
  RETURN private.stock_product_admin_save(CASE WHEN p_active THEN 'activate' ELSE 'deactivate' END,
    p_request_id, p_product_id, p_version, pg_catalog.jsonb_build_object('active', p_active));
END;
$$;

CREATE FUNCTION public.preview_stock_product_batch(p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.stock_check_product_admin();
  PERFORM private.stock_actor('manage', 'products');
  RETURN private.stock_product_admin_preview(p_rows);
END;
$$;

CREATE FUNCTION public.confirm_stock_product_batch(p_request_id uuid, p_preview_id uuid, p_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.stock_check_product_admin();
  PERFORM private.stock_actor('manage', 'products');
  RETURN private.stock_product_admin_confirm(p_request_id, p_preview_id, p_digest);
END;
$$;

REVOKE ALL ON FUNCTION
  private.stock_product_admin_limits(),
  private.stock_product_admin_state(),
  private.stock_check_product_admin(),
  public.stock_product_admin_capabilities(),
  public.list_stock_products(text, text, text, integer),
  public.create_stock_product(uuid, text, text, text, boolean),
  public.update_stock_product(uuid, uuid, text, text, text, boolean),
  public.set_stock_product_active(uuid, uuid, text, boolean),
  public.preview_stock_product_batch(jsonb),
  public.confirm_stock_product_batch(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.stock_product_admin_capabilities(),
  public.list_stock_products(text, text, text, integer),
  public.create_stock_product(uuid, text, text, text, boolean),
  public.update_stock_product(uuid, uuid, text, text, text, boolean),
  public.set_stock_product_active(uuid, uuid, text, boolean),
  public.preview_stock_product_batch(jsonb),
  public.confirm_stock_product_batch(uuid, uuid, text)
  TO authenticated;

-- Standalone installations only -----------------------------------------------------
DO $install$
DECLARE
  v_source text;
BEGIN
  IF to_regclass('private.stock_module_state') IS NOT NULL THEN
    SELECT product_source INTO v_source FROM private.stock_module_state WHERE module = 'stock';
  END IF;
  IF v_source IS DISTINCT FROM 'standalone' THEN
    RETURN;
  END IF;
  IF to_regclass('public.stock_products') IS NULL THEN
    RAISE EXCEPTION 'This installation is recorded as standalone, but public.stock_products does not exist';
  END IF;

  EXECUTE $standalone$

-- Batches checked and waiting for confirmation: for 30 minutes, the last five
-- of each person. digest covers the rows as understood, the products as they
-- were, the person and the installation.
CREATE TABLE private.stock_product_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  rows jsonb NOT NULL,
  digest text NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Answers already given, so that a repeated request gets the same one. Kept:
-- a request id is never good for a second change.
CREATE TABLE private.stock_product_requests (
  request_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  operation text NOT NULL,
  payload_sha256 text NOT NULL,
  answer jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Who changed which product, when, through what, and the changed fields
-- before and after. One row per changed product. Read by the owner only.
CREATE TABLE private.stock_product_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changed_at timestamptz NOT NULL,
  actor_id uuid NOT NULL,
  actor_email text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('create', 'edit', 'activate', 'deactivate', 'import')),
  action text NOT NULL CHECK (action IN ('create', 'update')),
  product_id uuid NOT NULL,
  sku text NOT NULL,
  changes jsonb NOT NULL,
  request_id uuid NOT NULL,
  preview_id uuid
);
CREATE INDEX stock_product_changes_product_idx ON private.stock_product_changes (product_id, id);

ALTER TABLE private.stock_product_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.stock_product_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.stock_product_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.stock_product_previews, private.stock_product_requests, private.stock_product_changes
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.stock_product_changes_id_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.stock_product_hash(p_value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_value::text, 'UTF8')), 'hex');
$$;

-- Changes whenever anything in the row does, metadata included. Opaque: only
-- compared, never read.
CREATE FUNCTION private.stock_product_version(p_product public.stock_products) RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT private.stock_product_hash(pg_catalog.jsonb_build_array(p_product.id, p_product.sku, p_product.name,
    p_product.active, p_product.barcode, p_product.metadata, extract(epoch FROM p_product.updated_at)));
$$;

-- A product as administrators see it: no metadata.
CREATE FUNCTION private.stock_product_json(p_product public.stock_products) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object('id', p_product.id, 'sku', p_product.sku, 'name', p_product.name,
    'barcode', p_product.barcode, 'active', p_product.active, 'created_at', p_product.created_at,
    'updated_at', p_product.updated_at, 'version', private.stock_product_version(p_product));
$$;

CREATE FUNCTION private.stock_product_admin_list(p_query text, p_status text, p_after text, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
DECLARE
  v_query constant text := pg_catalog.btrim(coalesce(p_query, ''));
  v_like constant text := '%' || pg_catalog.upper(private.stock_like_prefix(v_query));
  v_max constant integer := (private.stock_product_admin_limits() ->> 'page_size')::integer;
  v_limit constant integer := least(greatest(coalesce(p_limit, 50), 1), v_max);
  v_total bigint;
  v_items jsonb;
  v_last text;
  v_more boolean;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('active', 'inactive', 'all')
     OR pg_catalog.length(v_query) > (private.stock_product_admin_limits() ->> 'query_length')::integer THEN
    RAISE EXCEPTION 'Search with a status (active, inactive, all) and up to 100 characters'
      USING ERRCODE = '22023', DETAIL = '{"code": "invalid_request"}';
  END IF;

  SELECT pg_catalog.count(*) INTO v_total FROM public.stock_products p
  WHERE (p_status = 'all' OR p.active = (p_status = 'active'))
    AND (pg_catalog.upper(p.sku) LIKE v_like OR pg_catalog.upper(p.name) LIKE v_like OR pg_catalog.upper(p.barcode) LIKE v_like);

  -- upper(sku) is unique, so it is the whole order and the whole cursor.
  SELECT pg_catalog.jsonb_agg(private.stock_product_json(x.p) ORDER BY x.n) FILTER (WHERE x.n <= v_limit),
    pg_catalog.max((x.p).sku) FILTER (WHERE x.n = v_limit), pg_catalog.count(*) > v_limit
  INTO v_items, v_last, v_more
  FROM (
    SELECT p, pg_catalog.row_number() OVER (ORDER BY pg_catalog.upper(p.sku)) AS n
    FROM public.stock_products p
    WHERE (p_status = 'all' OR p.active = (p_status = 'active'))
      AND (pg_catalog.upper(p.sku) LIKE v_like OR pg_catalog.upper(p.name) LIKE v_like OR pg_catalog.upper(p.barcode) LIKE v_like)
      AND (p_after IS NULL OR pg_catalog.upper(p.sku) > pg_catalog.upper(p_after))
    ORDER BY pg_catalog.upper(p.sku)
    LIMIT v_limit + 1
  ) x;

  RETURN pg_catalog.jsonb_build_object('items', coalesce(v_items, '[]'::jsonb), 'total', v_total,
    'next_after', CASE WHEN v_more THEN v_last END);
END;
$$;

-- What the given rows would do to the products as they are now. The only
-- validation: single changes are a batch of one. Reads, never writes. Rows are
-- numbered by their place in the array, from 1. Codes match ignoring case, and
-- a product keeps the spelling it has.
CREATE FUNCTION private.stock_product_plan(p_rows jsonb) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH limits AS (
    SELECT (l ->> 'sku_length')::integer AS sku, (l ->> 'name_length')::integer AS name, (l ->> 'barcode_length')::integer AS barcode,
      -- Control characters and the spaces nobody sees: two codes that look the
      -- same would be two products for good, since codes never change.
      '[\u0001-\u001F\u007F-\u00A0\u00AD\u1680\u2000-\u200F\u2028-\u202F\u205F-\u2064\u3000\uFEFF]' AS unseen
    FROM private.stock_product_admin_limits() l
  ), given AS (
    SELECT i.n::integer AS n, i.item, pg_catalog.jsonb_typeof(i.item) = 'object' AS is_object,
      pg_catalog.jsonb_typeof(i.item -> 'sku') AS sku_type, pg_catalog.jsonb_typeof(i.item -> 'name') AS name_type,
      pg_catalog.jsonb_typeof(i.item -> 'barcode') AS barcode_type, pg_catalog.jsonb_typeof(i.item -> 'active') AS active_type,
      CASE pg_catalog.jsonb_typeof(i.item -> 'sku') WHEN 'string' THEN nullif(pg_catalog.btrim(i.item ->> 'sku'), '') END AS sku,
      CASE pg_catalog.jsonb_typeof(i.item -> 'name') WHEN 'string' THEN pg_catalog.btrim(i.item ->> 'name') ELSE '' END AS name,
      CASE pg_catalog.jsonb_typeof(i.item -> 'barcode') WHEN 'string' THEN nullif(pg_catalog.btrim(i.item ->> 'barcode'), '') END AS barcode,
      CASE pg_catalog.jsonb_typeof(i.item -> 'active') WHEN 'boolean' THEN (i.item ->> 'active')::boolean END AS active
    FROM pg_catalog.jsonb_array_elements(p_rows) WITH ORDINALITY AS i(item, n)
  ), matched AS (
    SELECT g.*, p.id, p.sku AS old_sku, p.name AS old_name, p.barcode AS old_barcode, p.active AS old_active,
      CASE WHEN p.id IS NOT NULL THEN private.stock_product_version(p) END AS version,
      pg_catalog.count(*) OVER (PARTITION BY pg_catalog.upper(g.sku)) AS same_sku,
      pg_catalog.min(g.n) OVER (PARTITION BY pg_catalog.upper(g.sku)) AS first_sku,
      pg_catalog.count(*) OVER (PARTITION BY g.barcode) AS same_barcode,
      pg_catalog.min(g.n) OVER (PARTITION BY g.barcode) AS first_barcode
    FROM given g LEFT JOIN public.stock_products p ON pg_catalog.upper(p.sku) = pg_catalog.upper(g.sku)
  ), checked AS (
    SELECT m.*, pg_catalog.to_jsonb(pg_catalog.array_remove(ARRAY[
      CASE WHEN NOT m.is_object THEN '{"field": "row", "code": "not_an_object"}'::jsonb END,
      CASE WHEN m.is_object THEN (
        SELECT pg_catalog.jsonb_build_object('field', pg_catalog.left(pg_catalog.min(k), 64), 'code', 'unexpected')
        FROM pg_catalog.jsonb_object_keys(CASE WHEN m.is_object THEN m.item ELSE '{}'::jsonb END) k
        WHERE k NOT IN ('sku', 'name', 'barcode', 'active') HAVING pg_catalog.count(*) > 0) END,
      CASE WHEN NOT m.is_object THEN NULL
        WHEN m.sku_type IS NULL OR m.sku_type = 'null' OR (m.sku_type = 'string' AND m.sku IS NULL)
          THEN '{"field": "sku", "code": "required"}'::jsonb
        WHEN m.sku_type <> 'string' THEN '{"field": "sku", "code": "not_text"}'::jsonb
        WHEN pg_catalog.length(m.sku) > l.sku THEN '{"field": "sku", "code": "too_long"}'::jsonb
        WHEN m.id IS NULL AND m.sku ~ l.unseen THEN '{"field": "sku", "code": "invalid_characters"}'::jsonb END,
      CASE WHEN m.sku IS NOT NULL AND m.same_sku > 1
        THEN pg_catalog.jsonb_build_object('field', 'sku', 'code', 'duplicate_in_batch', 'first_row', m.first_sku) END,
      CASE WHEN NOT m.is_object THEN NULL
        WHEN m.name_type IS NULL THEN '{"field": "name", "code": "required"}'::jsonb
        WHEN m.name_type NOT IN ('string', 'null') THEN '{"field": "name", "code": "not_text"}'::jsonb
        WHEN pg_catalog.length(m.name) > l.name THEN '{"field": "name", "code": "too_long"}'::jsonb END,
      CASE WHEN NOT m.is_object THEN NULL
        WHEN m.barcode_type IS NULL THEN '{"field": "barcode", "code": "required"}'::jsonb
        WHEN m.barcode_type NOT IN ('string', 'null') THEN '{"field": "barcode", "code": "not_text"}'::jsonb
        WHEN pg_catalog.length(m.barcode) > l.barcode THEN '{"field": "barcode", "code": "too_long"}'::jsonb
        WHEN m.barcode IS DISTINCT FROM m.old_barcode AND m.barcode ~ l.unseen
          THEN '{"field": "barcode", "code": "invalid_characters"}'::jsonb END,
      CASE WHEN m.barcode IS NOT NULL AND m.same_barcode > 1
        THEN pg_catalog.jsonb_build_object('field', 'barcode', 'code', 'duplicate_in_batch', 'first_row', m.first_barcode) END,
      -- Taken by a product outside this batch; one inside it shows its own new barcode.
      (SELECT pg_catalog.jsonb_build_object('field', 'barcode', 'code', 'taken', 'product_id', h.id, 'sku', h.sku)
       FROM public.stock_products h
       WHERE h.barcode = m.barcode AND h.id IS DISTINCT FROM m.id
         AND NOT EXISTS (SELECT FROM matched o WHERE o.id = h.id)),
      CASE WHEN NOT m.is_object THEN NULL
        WHEN m.active_type IS NULL OR m.active_type = 'null' THEN '{"field": "active", "code": "required"}'::jsonb
        WHEN m.active_type <> 'boolean' THEN '{"field": "active", "code": "not_boolean"}'::jsonb END
      ], NULL)) AS errors,
      CASE WHEN m.id IS NULL THEN ARRAY['name', 'barcode', 'active'] ELSE pg_catalog.array_remove(ARRAY[
        CASE WHEN m.name IS DISTINCT FROM m.old_name THEN 'name' END,
        CASE WHEN m.barcode IS DISTINCT FROM m.old_barcode THEN 'barcode' END,
        CASE WHEN m.active IS DISTINCT FROM m.old_active THEN 'active' END], NULL) END AS changes
    FROM matched m CROSS JOIN limits l
  ), planned AS (
    SELECT c.*, CASE WHEN c.errors <> '[]'::jsonb THEN 'invalid' WHEN c.id IS NULL THEN 'create'
      WHEN pg_catalog.cardinality(c.changes) = 0 THEN 'unchanged' ELSE 'update' END AS action
    FROM checked c
  )
  SELECT pg_catalog.jsonb_build_object(
    'valid', pg_catalog.count(*) FILTER (WHERE action = 'invalid') = 0,
    'totals', pg_catalog.jsonb_build_object(
      'rows', pg_catalog.count(*),
      'create', pg_catalog.count(*) FILTER (WHERE action = 'create'),
      'update', pg_catalog.count(*) FILTER (WHERE action = 'update'),
      'unchanged', pg_catalog.count(*) FILTER (WHERE action = 'unchanged'),
      'invalid', pg_catalog.count(*) FILTER (WHERE action = 'invalid'),
      'activate', pg_catalog.count(*) FILTER (WHERE action = 'update' AND active AND NOT old_active),
      'deactivate', pg_catalog.count(*) FILTER (WHERE action = 'update' AND old_active AND NOT active),
      'clear_name', pg_catalog.count(*) FILTER (WHERE action = 'update' AND name = '' AND old_name <> ''),
      'clear_barcode', pg_catalog.count(*) FILTER (WHERE action = 'update' AND barcode IS NULL AND old_barcode IS NOT NULL)),
    'rows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'row', n,
      'action', action,
      'product_id', id,
      'version', version,
      'sku', pg_catalog.left(coalesce(old_sku, sku), 64),
      'before', CASE WHEN id IS NOT NULL THEN pg_catalog.jsonb_build_object('name', old_name, 'barcode', old_barcode, 'active', old_active) END,
      'after', CASE WHEN action <> 'invalid' THEN pg_catalog.jsonb_build_object('name', name, 'barcode', barcode, 'active', active) END,
      'changes', CASE WHEN action = 'invalid' THEN '[]'::jsonb ELSE pg_catalog.to_jsonb(changes) END,
      'errors', errors) ORDER BY n), '[]'::jsonb))
  FROM planned;
$$;

-- Ties a plan to the person and to this installation in its present release.
CREATE FUNCTION private.stock_product_digest(p_plan jsonb, p_actor uuid) RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT private.stock_product_hash(pg_catalog.jsonb_build_array(p_plan, p_actor,
    (SELECT pg_catalog.jsonb_build_array(s.version, s.baseline, s.product_source, extract(epoch FROM s.installed_at),
       extract(epoch FROM s.updated_at))
     FROM private.stock_module_state s WHERE s.module = 'stock')));
$$;

-- The answer already given to this request, or null. The same id with other
-- data, for another operation or from another person is refused.
CREATE FUNCTION private.stock_product_answer(p_request_id uuid, p_actor uuid, p_operation text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
DECLARE
  v_request private.stock_product_requests;
BEGIN
  SELECT * INTO v_request FROM private.stock_product_requests r WHERE r.request_id = p_request_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_request.actor_id <> p_actor OR v_request.operation <> p_operation
     OR v_request.payload_sha256 <> private.stock_product_hash(p_payload) THEN
    RAISE EXCEPTION 'This request was already used for another change'
      USING ERRCODE = '55000', DETAIL = '{"code": "request_reused"}';
  END IF;
  RETURN v_request.answer;
END;
$$;

-- Writes a valid plan and its record. Only with the lock on
-- public.stock_products held since before the plan was made.
CREATE FUNCTION private.stock_product_apply(p_plan jsonb, p_operation text, p_request_id uuid, p_preview_id uuid, p_email text)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_now constant timestamptz := pg_catalog.clock_timestamp();
BEGIN
  -- Let go of every barcode that changes first, so that products of one batch
  -- can exchange them.
  UPDATE public.stock_products p SET barcode = NULL
  FROM pg_catalog.jsonb_array_elements(p_plan -> 'rows') r
  WHERE r ->> 'action' = 'update' AND r -> 'changes' ? 'barcode'
    AND p.id = (r ->> 'product_id')::uuid AND p.barcode IS NOT NULL;

  UPDATE public.stock_products p
  SET name = r -> 'after' ->> 'name', barcode = r -> 'after' ->> 'barcode',
    active = (r -> 'after' ->> 'active')::boolean, updated_at = v_now
  FROM pg_catalog.jsonb_array_elements(p_plan -> 'rows') r
  WHERE r ->> 'action' = 'update' AND p.id = (r ->> 'product_id')::uuid;

  INSERT INTO public.stock_products (sku, name, barcode, active, created_at, updated_at)
  SELECT r ->> 'sku', r -> 'after' ->> 'name', r -> 'after' ->> 'barcode', (r -> 'after' ->> 'active')::boolean, v_now, v_now
  FROM pg_catalog.jsonb_array_elements(p_plan -> 'rows') r
  WHERE r ->> 'action' = 'create'
  ORDER BY (r ->> 'row')::integer;

  INSERT INTO private.stock_product_changes
    (changed_at, actor_id, actor_email, operation, action, product_id, sku, changes, request_id, preview_id)
  SELECT v_now, auth.uid(), p_email, p_operation, r ->> 'action', p.id, p.sku,
    (SELECT pg_catalog.jsonb_object_agg(f, pg_catalog.jsonb_build_object('before', r -> 'before' -> f, 'after', r -> 'after' -> f))
     FROM pg_catalog.jsonb_array_elements_text(r -> 'changes') f),
    p_request_id, p_preview_id
  FROM pg_catalog.jsonb_array_elements(p_plan -> 'rows') r
  JOIN public.stock_products p ON pg_catalog.upper(p.sku) = pg_catalog.upper(r ->> 'sku')
  WHERE r ->> 'action' IN ('create', 'update')
  ORDER BY (r ->> 'row')::integer;
END;
$$;

-- One product: created, edited, activated or deactivated. p_item has only the
-- fields given; the others stay.
CREATE FUNCTION private.stock_product_admin_save(p_operation text, p_request_id uuid, p_product_id uuid, p_version text, p_item jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_actor constant uuid := auth.uid();
  v_payload constant jsonb := pg_catalog.jsonb_build_array(p_product_id, p_version, p_item);
  v_email text;
  v_answer jsonb;
  v_product public.stock_products;
  v_plan jsonb;
  v_row jsonb;
  v_errors jsonb;
  v_taken boolean;
BEGIN
  IF p_request_id IS NULL OR (p_operation <> 'create' AND (p_product_id IS NULL OR p_version IS NULL)) THEN
    RAISE EXCEPTION 'A change needs a request id, and an edit the product and the version seen'
      USING ERRCODE = '22023', DETAIL = '{"code": "invalid_request"}';
  END IF;

  LOCK TABLE public.stock_products IN SHARE ROW EXCLUSIVE MODE;
  v_email := private.stock_actor('manage', 'products');
  v_answer := private.stock_product_answer(p_request_id, v_actor, p_operation, v_payload);
  IF v_answer IS NOT NULL THEN
    RETURN v_answer;
  END IF;

  IF p_operation <> 'create' THEN
    SELECT * INTO v_product FROM public.stock_products p WHERE p.id = p_product_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'There is no such product' USING ERRCODE = 'P0002', DETAIL = '{"code": "not_found"}';
    END IF;
    IF private.stock_product_version(v_product) <> p_version THEN
      RAISE EXCEPTION 'The product changed since it was read'
        USING ERRCODE = '55000', DETAIL = pg_catalog.jsonb_build_object('code', 'stale_version',
          'current', private.stock_product_json(v_product))::text;
    END IF;
  END IF;

  v_plan := private.stock_product_plan(pg_catalog.jsonb_build_array(CASE WHEN p_operation = 'create' THEN p_item
    ELSE pg_catalog.jsonb_build_object('sku', v_product.sku, 'name', v_product.name, 'barcode', v_product.barcode,
      'active', v_product.active) || p_item END));
  v_row := v_plan -> 'rows' -> 0;
  v_errors := v_row -> 'errors';
  IF p_operation = 'create' AND v_row ->> 'product_id' IS NOT NULL THEN
    v_errors := v_errors || pg_catalog.jsonb_build_object('field', 'sku', 'code', 'taken',
      'product_id', v_row -> 'product_id', 'sku', v_row -> 'sku');
  END IF;
  IF v_errors <> '[]'::jsonb THEN
    v_taken := NOT EXISTS (SELECT FROM pg_catalog.jsonb_array_elements(v_errors) e WHERE e ->> 'code' <> 'taken');
    RAISE EXCEPTION '%', CASE WHEN v_taken THEN 'Another product has this code or barcode' ELSE 'The product is not valid' END
      USING ERRCODE = CASE WHEN v_taken THEN '23505' ELSE '22023' END,
        DETAIL = pg_catalog.jsonb_build_object('code', CASE WHEN v_taken THEN 'taken' ELSE 'invalid' END, 'errors', v_errors)::text;
  END IF;

  IF v_row ->> 'action' <> 'unchanged' THEN
    PERFORM private.stock_product_apply(v_plan, p_operation, p_request_id, NULL, v_email);
  END IF;
  SELECT * INTO v_product FROM public.stock_products p WHERE pg_catalog.upper(p.sku) = pg_catalog.upper(v_row ->> 'sku');
  v_answer := pg_catalog.jsonb_build_object(
    'result', CASE v_row ->> 'action' WHEN 'create' THEN 'created' WHEN 'update' THEN 'updated' ELSE 'unchanged' END,
    'product', private.stock_product_json(v_product));
  INSERT INTO private.stock_product_requests (request_id, actor_id, operation, payload_sha256, answer)
  VALUES (p_request_id, v_actor, p_operation, private.stock_product_hash(v_payload), v_answer);
  RETURN v_answer;
END;
$$;

-- Checks a batch. Writes only the preview, and only if every row is valid.
CREATE FUNCTION private.stock_product_admin_preview(p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_limits constant jsonb := private.stock_product_admin_limits();
  v_actor constant uuid := auth.uid();
  v_now constant timestamptz := pg_catalog.clock_timestamp();
  v_expires constant timestamptz := v_now + pg_catalog.make_interval(mins => (v_limits ->> 'preview_minutes')::integer);
  v_problem text;
  v_plan jsonb;
  v_id uuid;
  v_digest text;
BEGIN
  v_problem := CASE
    WHEN p_rows IS NULL OR pg_catalog.jsonb_typeof(p_rows) <> 'array' THEN 'not_an_array'
    WHEN pg_catalog.octet_length(p_rows::text) > (v_limits ->> 'max_bytes')::integer THEN 'too_large'
    WHEN pg_catalog.jsonb_array_length(p_rows) = 0 THEN 'empty'
    WHEN pg_catalog.jsonb_array_length(p_rows) > (v_limits ->> 'max_rows')::integer THEN 'too_many_rows' END;
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'The batch cannot be read' USING ERRCODE = '22023', DETAIL = pg_catalog.jsonb_build_object(
      'code', 'invalid', 'errors', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field', 'rows', 'code', v_problem)))::text;
  END IF;

  v_plan := private.stock_product_plan(p_rows);
  IF (v_plan ->> 'valid')::boolean THEN
    v_digest := private.stock_product_digest(v_plan, v_actor);
    INSERT INTO private.stock_product_previews (actor_id, rows, digest, created_at, expires_at)
    VALUES (v_actor, p_rows, v_digest, v_now, v_expires)
    RETURNING id INTO v_id;
  END IF;
  -- What nobody can confirm any more. Rows in use elsewhere are left for the next time.
  DELETE FROM private.stock_product_previews WHERE id IN (
    SELECT p.id FROM private.stock_product_previews p
    WHERE p.expires_at <= v_now
      OR (p.actor_id = v_actor AND p.id NOT IN (
        SELECT k.id FROM private.stock_product_previews k WHERE k.actor_id = v_actor
        ORDER BY k.created_at DESC, k.id LIMIT (v_limits ->> 'previews')::integer))
    ORDER BY p.id FOR UPDATE SKIP LOCKED);
  RETURN v_plan || pg_catalog.jsonb_build_object('preview_id', v_id, 'digest', v_digest,
    'expires_at', CASE WHEN v_id IS NOT NULL THEN v_expires END);
END;
$$;

-- Applies a preview, whole or not at all. The rows are planned again under the
-- lock: only the same plan, for the same products in the same state, goes in.
CREATE FUNCTION private.stock_product_admin_confirm(p_request_id uuid, p_preview_id uuid, p_digest text) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_actor constant uuid := auth.uid();
  v_payload constant jsonb := pg_catalog.jsonb_build_array(p_preview_id, p_digest);
  v_email text;
  v_answer jsonb;
  v_preview private.stock_product_previews;
  v_plan jsonb;
BEGIN
  IF p_request_id IS NULL OR p_preview_id IS NULL OR p_digest IS NULL THEN
    RAISE EXCEPTION 'A confirmation needs a request id, the preview and its digest'
      USING ERRCODE = '22023', DETAIL = '{"code": "invalid_request"}';
  END IF;

  LOCK TABLE public.stock_products IN SHARE ROW EXCLUSIVE MODE;
  v_email := private.stock_actor('manage', 'products');
  v_answer := private.stock_product_answer(p_request_id, v_actor, 'import', v_payload);
  IF v_answer IS NOT NULL THEN
    RETURN v_answer;
  END IF;

  SELECT * INTO v_preview FROM private.stock_product_previews p
  WHERE p.id = p_preview_id AND p.actor_id = v_actor AND p.expires_at > pg_catalog.clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The preview expired, was used or does not exist'
      USING ERRCODE = '55000', DETAIL = '{"code": "preview_unavailable"}';
  END IF;
  IF v_preview.digest <> p_digest THEN
    RAISE EXCEPTION 'These are not the rows that were checked'
      USING ERRCODE = '55000', DETAIL = '{"code": "preview_mismatch"}';
  END IF;
  v_plan := private.stock_product_plan(v_preview.rows);
  IF private.stock_product_digest(v_plan, v_actor) <> v_preview.digest THEN
    RAISE EXCEPTION 'The products changed since the preview'
      USING ERRCODE = '55000', DETAIL = '{"code": "preview_stale"}';
  END IF;

  PERFORM private.stock_product_apply(v_plan, 'import', p_request_id, p_preview_id, v_email);
  DELETE FROM private.stock_product_previews WHERE id = p_preview_id;
  v_answer := pg_catalog.jsonb_build_object(
    'result', CASE WHEN (v_plan -> 'totals' ->> 'unchanged') = (v_plan -> 'totals' ->> 'rows') THEN 'unchanged' ELSE 'applied' END,
    'totals', v_plan -> 'totals', 'confirmed_at', pg_catalog.clock_timestamp());
  INSERT INTO private.stock_product_requests (request_id, actor_id, operation, payload_sha256, answer)
  VALUES (p_request_id, v_actor, 'import', private.stock_product_hash(v_payload), v_answer);
  RETURN v_answer;
END;
$$;

REVOKE ALL ON FUNCTION
  private.stock_product_hash(jsonb),
  private.stock_product_version(public.stock_products),
  private.stock_product_json(public.stock_products),
  private.stock_product_admin_list(text, text, text, integer),
  private.stock_product_plan(jsonb),
  private.stock_product_digest(jsonb, uuid),
  private.stock_product_answer(uuid, uuid, text, jsonb),
  private.stock_product_apply(jsonb, text, uuid, uuid, text),
  private.stock_product_admin_save(text, uuid, uuid, text, jsonb),
  private.stock_product_admin_preview(jsonb),
  private.stock_product_admin_confirm(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

  $standalone$;

  -- Create-only: grants its default roles only when it adds the permission.
  PERFORM private.access_register_permission('stock', 'manage', 'products', 'Manage Products',
    'Create, edit, activate, deactivate and import products', ARRAY['super_admin', 'admin']);
END;
$install$;

NOTIFY pgrst, 'reload schema';

COMMIT;

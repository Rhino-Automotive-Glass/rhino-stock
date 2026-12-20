-- Stock product interface (Phase 1B), for the existing Rhino database.
--
-- Apply by hand after 20261219000002_stock_movements_and_review.sql and BEFORE
-- deploying the app version whose /api/inventory/search calls
-- public.search_stock_products.
-- Applied in production on 2026-12-20, at the owner's request with
-- `supabase db query --file` (the same SQL, not db push); production's Stock
-- catalog matched the replay before (212 facts) and after (218).
-- Never with `supabase db push`. Never apply supabase/module/ (the standalone
-- baseline) to this database.
--
-- Until now Stock read Rhino Code's public.product_codes directly
-- (product_code_data ->> 'generated', status = 'active') inside two functions,
-- and the app asked code.app.rhinoautoglass.mx to search products with the
-- user's access token. From here on Stock reads products only through two
-- functions with a fixed signature, the product interface:
--
--   private.stock_product(uuid)                 one product, any status
--   private.stock_product_search(text, integer) active products by code prefix
--
-- returning (id uuid, sku text, name text, active boolean, barcode text,
-- metadata jsonb). This file gives them the Rhino adapter: a read-only mapping
-- of product_codes (id -> id, generated -> sku, displayName/generated -> name,
-- status = 'active' -> active, verified -> metadata). Standalone installations
-- replace the same two functions with supabase/module/products/standalone.sql.
-- Product UUIDs, codes, statuses and every stored piece stay exactly as they
-- are; Rhino Code's tables, policies and logic are not touched.
--
-- Behaviour is unchanged for printing and correcting (same product, same code,
-- same "Product not found" P0002 for missing or non-active products). Search
-- moves from Rhino Code's HTTP API to public.search_stock_products, which
-- needs a signed-in user holding stock.create.inventory,
-- stock.adjust_inventory.inventory or stock.print.labels (the actions that
-- pick a product), escapes LIKE wildcards and returns at most 50 rows.
--
-- Undo (only together with going back to the previous app version):
-- run print_stock_labels from 20261212000003_stock_pieces.sql and
-- correct_stock_piece_product from 20261217000001_move_pieces.sql with
-- CREATE OR REPLACE, then DROP FUNCTION public.search_stock_products(text, integer),
-- private.stock_product_search(text, integer), private.stock_product(uuid),
-- private.stock_like_prefix(text), private.stock_check_product_reader().

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.product_codes') IS NULL THEN
    RAISE EXCEPTION 'This migration is for the Rhino database: public.product_codes is missing. '
      'Standalone installations use supabase/module/ instead.';
  END IF;
  IF to_regprocedure('public.register_stock_piece(uuid, text, uuid, uuid)') IS NULL
     OR to_regclass('private.stock_put_down_requests') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261219000001 and 20261219000002 first';
  END IF;
END $$;

-- Shared by every adapter: a typed text as a LIKE prefix, its wildcards literal.
CREATE FUNCTION private.stock_like_prefix(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(p_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

-- Who may search products: whoever picks one (manual counts, labels).
CREATE FUNCTION private.stock_check_product_reader() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (
    public.user_has_permission('stock', 'create', 'inventory')
    OR public.user_has_permission('stock', 'adjust_inventory', 'inventory')
    OR public.user_has_permission('stock', 'print', 'labels')
  ) THEN
    RAISE EXCEPTION 'Missing permission to search products' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Product interface, Rhino adapter. One product by id, whatever its status.
CREATE FUNCTION private.stock_product(p_id uuid)
RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT pc.id,
    nullif(pc.product_code_data ->> 'generated', ''),
    coalesce(pc.description_data ->> 'displayName', pc.description_data ->> 'generated', ''),
    coalesce(pc.status = 'active', false),
    NULL::text,
    pg_catalog.jsonb_build_object('source', 'rhino', 'verified', coalesce(pc.verified, false))
  FROM public.product_codes pc
  WHERE pc.id = p_id;
$$;

-- Product interface, Rhino adapter. Active products whose code starts with the
-- typed text, as Rhino Code's own search does.
CREATE FUNCTION private.stock_product_search(p_query text, p_limit integer)
RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT pc.id,
    pc.product_code_data ->> 'generated',
    coalesce(pc.description_data ->> 'displayName', pc.description_data ->> 'generated', ''),
    true,
    NULL::text,
    pg_catalog.jsonb_build_object('source', 'rhino', 'verified', coalesce(pc.verified, false))
  FROM public.product_codes pc
  WHERE pc.status = 'active'
    AND nullif(pc.product_code_data ->> 'generated', '') IS NOT NULL
    AND (pc.product_code_data ->> 'generated') ILIKE private.stock_like_prefix(p_query)
  ORDER BY pc.product_code_data ->> 'generated', pc.id
  LIMIT p_limit;
$$;

-- What the app's product search calls. Same shape as Rhino Code's API answer.
CREATE FUNCTION public.search_stock_products(p_query text, p_limit integer DEFAULT 20)
RETURNS TABLE (id uuid, code text, description text, verified boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_query constant text := pg_catalog.btrim(p_query);
BEGIN
  PERFORM private.stock_check_product_reader();
  IF v_query IS NULL OR pg_catalog.length(v_query) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'Type 1 to 64 characters to search' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT s.id, s.sku, s.name, coalesce((s.metadata ->> 'verified')::boolean, false)
  FROM private.stock_product_search(v_query, least(greatest(coalesce(p_limit, 20), 1), 50)) s
  WHERE s.active;
END;
$$;

-- As in 20261212000003_stock_pieces.sql, except that the product comes from
-- the product interface.
CREATE OR REPLACE FUNCTION public.print_stock_labels(p_product_code_id uuid, p_quantity integer, p_batch_id uuid)
RETURNS SETOF public.stock_pieces
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('print', 'labels');
  v_code text;
BEGIN
  IF p_batch_id IS NULL OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Between 1 and 100 labels per print' USING ERRCODE = '22023';
  END IF;

  -- The same print sent twice (double tap, retry) waits here, then finds the
  -- labels the first one made.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_batch_id::text, 0));

  IF NOT EXISTS (SELECT 1 FROM public.stock_pieces WHERE batch_id = p_batch_id) THEN
    -- Only an active product, through the product interface.
    SELECT nullif(pg_catalog.btrim(p.sku), '') INTO v_code
    FROM private.stock_product(p_product_code_id) p
    WHERE p.active;

    IF v_code IS NULL THEN
      RAISE EXCEPTION 'Product not found' USING ERRCODE = 'P0002';
    END IF;

    WITH printed AS (
      INSERT INTO public.stock_pieces (product_code_id, etiquetado, batch_id, created_by)
      SELECT p_product_code_id, v_code, p_batch_id, v_actor
      FROM pg_catalog.generate_series(1, p_quantity)
      RETURNING id
    )
    INSERT INTO public.stock_piece_events (piece_id, action, actor, scan_id)
    SELECT id, 'printed', v_actor, p_batch_id FROM printed;
  END IF;

  RETURN QUERY SELECT * FROM public.stock_pieces WHERE batch_id = p_batch_id ORDER BY id;
END;
$$;

-- As in 20261217000001_move_pieces.sql, except that the product comes from the
-- product interface.
CREATE OR REPLACE FUNCTION public.correct_stock_piece_product(p_piece_id bigint, p_product_code_id uuid, p_scan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('print', 'labels');
  v_piece public.stock_pieces;
  v_code text;
BEGIN
  IF p_product_code_id IS NULL OR p_scan_id IS NULL THEN
    RAISE EXCEPTION 'A product and a scan id are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_piece FROM public.stock_pieces WHERE id = p_piece_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'unknown', 'piece', NULL);
  END IF;

  -- This same correction, sent again (double tap, lost answer): as the first time.
  IF EXISTS (
    SELECT 1 FROM public.stock_piece_events
    WHERE piece_id = p_piece_id AND scan_id = p_scan_id AND action = 'corrected'
  ) THEN
    RETURN jsonb_build_object('result', 'corrected', 'piece', to_jsonb(v_piece));
  END IF;

  IF v_piece.status NOT IN ('printed', 'in_rack', 'in_hand') THEN
    RETURN jsonb_build_object('result', 'not_correctable', 'piece', to_jsonb(v_piece));
  END IF;

  -- Only an active product, through the product interface.
  SELECT nullif(pg_catalog.btrim(p.sku), '') INTO v_code
  FROM private.stock_product(p_product_code_id) p
  WHERE p.active;

  IF v_code IS NULL THEN
    RAISE EXCEPTION 'Product not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_piece.product_code_id = p_product_code_id AND v_piece.etiquetado = v_code THEN
    RETURN jsonb_build_object('result', 'unchanged', 'piece', to_jsonb(v_piece));
  END IF;

  INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, actor, scan_id, etiquetado_antes, etiquetado)
  VALUES (p_piece_id, 'corrected', v_piece.ubicacion, v_actor, p_scan_id, v_piece.etiquetado, v_code);

  UPDATE public.stock_pieces
  SET product_code_id = p_product_code_id, etiquetado = v_code, updated_at = now()
  WHERE id = p_piece_id
  RETURNING * INTO v_piece;

  RETURN jsonb_build_object('result', 'corrected', 'piece', to_jsonb(v_piece));
END;
$$;

REVOKE ALL ON FUNCTION
  private.stock_like_prefix(text),
  private.stock_check_product_reader(),
  private.stock_product(uuid),
  private.stock_product_search(text, integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.search_stock_products(text, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.search_stock_products(text, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Check (read-only):
-- SELECT p.oid::regprocedure, p.prosecdef, p.proconfig, p.proacl FROM pg_proc p
--   JOIN pg_namespace n ON n.oid = p.pronamespace
--   WHERE p.proname IN ('stock_product', 'stock_product_search', 'search_stock_products',
--     'stock_like_prefix', 'stock_check_product_reader', 'print_stock_labels', 'correct_stock_piece_product');

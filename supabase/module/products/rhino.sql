-- Stock module: Rhino-compatible product source.
--
-- The same read-only mapping of Rhino Code's public.product_codes that
-- supabase/migrations/20261220000001_stock_product_interface.sql installs in
-- the existing Rhino database (function bodies are identical; equivalence.sh
-- compares them). For an installation that also runs Rhino Code: product
-- UUIDs, generated codes and statuses are Rhino Code's, unchanged.
-- A fragment of the installation transaction (no BEGIN/COMMIT), after
-- baseline/stock.sql. Requires public.product_codes; changes nothing in it.

DO $$
DECLARE
  missing text;
BEGIN
  IF to_regprocedure('private.stock_product(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Install baseline/stock.sql first';
  END IF;
  IF to_regclass('private.stock_module_state') IS NOT NULL
     AND EXISTS (SELECT FROM private.stock_module_state WHERE product_source <> 'rhino') THEN
    RAISE EXCEPTION 'This installation already uses another product source; switching is not supported';
  END IF;
  SELECT string_agg(c, ', ') INTO missing
  FROM unnest(ARRAY['id', 'product_code_data', 'description_data', 'status', 'verified']) c
  WHERE to_regclass('public.product_codes') IS NULL OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = to_regclass('public.product_codes') AND a.attname = c AND a.attnum > 0
      AND NOT a.attisdropped);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'The Rhino product source needs Rhino Code''s public.product_codes (missing: %)', missing
      USING ERRCODE = '55000',
        HINT = 'Use --product-source standalone for an installation without Rhino Code';
  END IF;
END;
$$;

-- Product interface, Rhino adapter. One product by id, whatever its status.
CREATE OR REPLACE FUNCTION private.stock_product(p_id uuid)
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
CREATE OR REPLACE FUNCTION private.stock_product_search(p_query text, p_limit integer)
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

REVOKE ALL ON FUNCTION private.stock_product(uuid), private.stock_product_search(text, integer)
  FROM PUBLIC, anon, authenticated, service_role;

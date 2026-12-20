-- Stock module: standalone (customer-owned) product source.
--
-- For an installation without Rhino Code. Products live in
-- public.stock_products, owned by the Stock module; the product interface
-- (private.stock_product, private.stock_product_search) reads them. Products
-- are written only by the database owner through private.stock_put_product
-- (fixtures today, the Phase 3 spreadsheet import later): there is no API
-- write path and no product management screen yet.
--
-- Rules (docs/platform/product-interface.md):
--   * id: uuid, stable forever; stock_pieces.product_code_id stores it.
--   * sku: text exactly as given (trimmed), 1-64 characters. Leading zeros and
--     digits-only codes are kept as text. Unique ignoring case, so "abc" and
--     "ABC" are the same product; "0123" and "123" are different products.
--   * barcode: optional, unique when present.
--   * active = false hides a product from search, printing and correcting;
--     pieces already printed keep their code (stock_pieces.etiquetado).
--   * A product referenced by a piece cannot be deleted: deactivate it.
-- A fragment of the installation transaction (no BEGIN/COMMIT), after
-- baseline/stock.sql.

DO $$
BEGIN
  IF to_regprocedure('private.stock_product(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Install baseline/stock.sql first';
  END IF;
  IF to_regclass('private.stock_module_state') IS NOT NULL
     AND EXISTS (SELECT FROM private.stock_module_state WHERE product_source <> 'standalone') THEN
    RAISE EXCEPTION 'This installation already uses another product source; switching is not supported';
  END IF;
  IF to_regclass('public.stock_products') IS NOT NULL THEN
    RAISE EXCEPTION 'public.stock_products already exists';
  END IF;
END;
$$;

CREATE TABLE public.stock_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL CHECK (sku = btrim(sku) AND length(sku) BETWEEN 1 AND 64),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 300),
  active boolean NOT NULL DEFAULT true,
  barcode text CHECK (barcode IS NULL OR (barcode = btrim(barcode) AND length(barcode) BETWEEN 1 AND 64)),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX stock_products_sku_key ON public.stock_products (upper(sku));
CREATE UNIQUE INDEX stock_products_barcode_key ON public.stock_products (barcode) WHERE barcode IS NOT NULL;
-- Prefix search on the code, ignoring case (LIKE on upper(sku)).
CREATE INDEX stock_products_sku_prefix_idx ON public.stock_products (upper(sku) text_pattern_ops) WHERE active;

ALTER TABLE public.stock_products ENABLE ROW LEVEL SECURITY;
-- No API access: reads go through public.search_stock_products and the Stock
-- functions, writes through the owner-only private.stock_put_product.
REVOKE ALL ON public.stock_products FROM PUBLIC, anon, authenticated, service_role;

-- History stays readable: a product that a piece refers to is deactivated,
-- never deleted.
CREATE FUNCTION private.stock_keep_referenced_product() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.stock_pieces WHERE product_code_id = OLD.id) THEN
    RAISE EXCEPTION 'Product % has labelled pieces; deactivate it instead', OLD.sku
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER stock_keep_referenced_product BEFORE DELETE ON public.stock_products
  FOR EACH ROW EXECUTE FUNCTION private.stock_keep_referenced_product();

-- Adds a product, or updates the one with the same code (ignoring case).
-- p_id: the id to give a new product (imports that keep their own ids); an
-- existing product keeps its id, and a different p_id for it is refused.
-- Owner only. Returns the product id.
CREATE FUNCTION private.stock_put_product(
  p_sku text,
  p_name text,
  p_active boolean DEFAULT true,
  p_barcode text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_sku constant text := btrim(p_sku);
  v_existing uuid;
BEGIN
  IF v_sku IS NULL OR length(v_sku) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'A product code has 1 to 64 characters' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock.product:' || upper(v_sku), 0));

  SELECT id INTO v_existing FROM public.stock_products WHERE upper(sku) = upper(v_sku);
  IF FOUND THEN
    IF p_id IS NOT NULL AND p_id <> v_existing THEN
      RAISE EXCEPTION 'Product code % already belongs to product %', v_sku, v_existing
        USING ERRCODE = '23505';
    END IF;
    UPDATE public.stock_products
    SET name = coalesce(btrim(p_name), ''), active = coalesce(p_active, true),
      barcode = nullif(btrim(p_barcode), ''), metadata = coalesce(p_metadata, '{}'::jsonb),
      updated_at = now()
    WHERE id = v_existing;
    RETURN v_existing;
  END IF;

  INSERT INTO public.stock_products (id, sku, name, active, barcode, metadata)
  VALUES (coalesce(p_id, gen_random_uuid()), v_sku, coalesce(btrim(p_name), ''), coalesce(p_active, true),
    nullif(btrim(p_barcode), ''), coalesce(p_metadata, '{}'::jsonb))
  RETURNING id INTO v_existing;
  RETURN v_existing;
END;
$$;

-- Product interface, standalone adapter. One product by id, whatever its status.
CREATE OR REPLACE FUNCTION private.stock_product(p_id uuid)
RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT p.id, p.sku, p.name, p.active, p.barcode, p.metadata
  FROM public.stock_products p
  WHERE p.id = p_id;
$$;

-- Product interface, standalone adapter. Active products whose code starts
-- with the typed text (ignoring case), or whose barcode is exactly it.
CREATE OR REPLACE FUNCTION private.stock_product_search(p_query text, p_limit integer)
RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT p.id, p.sku, p.name, p.active, p.barcode, p.metadata
  FROM public.stock_products p
  WHERE p.active
    AND (upper(p.sku) LIKE upper(private.stock_like_prefix(p_query)) OR p.barcode = p_query)
  ORDER BY upper(p.sku), p.sku, p.id
  LIMIT p_limit;
$$;

REVOKE ALL ON FUNCTION
  private.stock_keep_referenced_product(),
  private.stock_put_product(text, text, boolean, text, jsonb, uuid),
  private.stock_product(uuid),
  private.stock_product_search(text, integer)
  FROM PUBLIC, anon, authenticated, service_role;

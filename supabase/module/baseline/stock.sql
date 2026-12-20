-- ============================================================================
-- Stock module: clean standalone baseline
-- ============================================================================
-- Module:    stock
-- Baseline:  20261220000001
--
-- Installs every Stock database object on a database that already has the
-- Access module (Phase 1A). It is the state that supabase/migrations/ reaches
-- up to and including 20261220000001_stock_product_interface.sql, minus what
-- belongs to Rhino only:
--   * no public.product_codes reads: the product interface
--     (private.stock_product, private.stock_product_search) starts
--     unconfigured here; supabase/module/products/<source>.sql supplies it
--   * no rack list seeded from racks typed in the past (20261214000001)
--   * no Access rows inserted by hand: permissions are registered through the
--     Access registration API (supabase/module/register.sql)
-- Object names, columns (and their order), constraint and index names
-- (including the legacy idx_inventory_* / inventory_pkey names of
-- product_stock) and function bodies are the same as in the Rhino database,
-- so every later migration applies to both. tests/standalone/equivalence.sh
-- proves it by comparing the two catalogs.
--
-- This file is a FRAGMENT of one installation transaction: it has no
-- BEGIN/COMMIT. Apply it only through scripts/stock-db.sh install (or the
-- Phase 1C provisioner following supabase/module/module.json), which runs
-- checks/access-contract.sql first in the same transaction. Never apply it to
-- the existing Rhino database, and never edit it to change behaviour: add a
-- migration in supabase/migrations/ instead.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Guard. Fail before changing anything.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF current_setting('stock.install.contract_ok', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Run supabase/module/checks/access-contract.sql first, in the same transaction '
      '(scripts/stock-db.sh install does this)';
  END IF;
  IF to_regclass('public.stock_pieces') IS NOT NULL OR to_regclass('public.product_stock') IS NOT NULL THEN
    RAISE EXCEPTION 'Stock tables already exist; the baseline installs only into a database without Stock';
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Installation ledger (Stock's own; see docs/platform/migration-strategy.md)
-- ----------------------------------------------------------------------------
CREATE TABLE private.stock_module_state (
  module text PRIMARY KEY CHECK (module = 'stock'),
  version text NOT NULL,
  baseline text NOT NULL,
  product_source text NOT NULL CHECK (product_source IN ('standalone', 'rhino')),
  access_contract jsonb NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE private.stock_schema_migrations (
  version text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('baseline', 'migration', 'product_source', 'registration')),
  name text NOT NULL,
  sha256 text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.stock_module_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.stock_schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.stock_module_state, private.stock_schema_migrations
  FROM PUBLIC, anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Manual counts (product_stock). Columns and legacy names as in production.
-- ----------------------------------------------------------------------------
-- Shared legacy trigger helper. Rhino Code uses the same function, so it is
-- created only when missing and never dropped by Stock.
DO $$
BEGIN
  IF to_regprocedure('public.update_updated_at_column()') IS NULL THEN
    CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $fn$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$fn$;
    REVOKE ALL ON FUNCTION public.update_updated_at_column() FROM PUBLIC, anon, authenticated, service_role;
  END IF;
END;
$$;

CREATE TABLE public.product_stock (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  etiquetado text NOT NULL,
  ubicacion text NOT NULL,
  unidades integer DEFAULT 0 NOT NULL,
  etiquetado_por text NOT NULL,
  ubicado_por text NOT NULL,
  contado_por text NOT NULL,
  confirmado_por text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  unidades_2 integer,
  contado_por_2 text,
  CONSTRAINT inventory_pkey PRIMARY KEY (id)
);
CREATE INDEX idx_inventory_confirmado_por ON public.product_stock USING btree (confirmado_por);
CREATE INDEX idx_inventory_contado_por ON public.product_stock USING btree (contado_por);
CREATE INDEX idx_inventory_contado_por_2 ON public.product_stock USING btree (contado_por_2);
CREATE INDEX idx_inventory_etiquetado ON public.product_stock USING btree (etiquetado);
CREATE INDEX idx_inventory_etiquetado_por ON public.product_stock USING btree (etiquetado_por);
CREATE INDEX idx_inventory_ubicacion ON public.product_stock USING btree (ubicacion);
CREATE INDEX idx_inventory_ubicado_por ON public.product_stock USING btree (ubicado_por);

-- ----------------------------------------------------------------------------
-- 3. Areas, racks, pieces and their history
-- ----------------------------------------------------------------------------
CREATE TABLE public.stock_areas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 40),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE public.stock_racks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- What is written on the rack, so no two share it, whatever their area.
  name text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 40),
  area_id bigint NOT NULL REFERENCES public.stock_areas (id),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX stock_racks_area_idx ON public.stock_racks (area_id);

CREATE TABLE public.stock_pieces (
  -- The number printed on the label and inside its QR code.
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The product interface id (private.stock_product). No foreign key: the
  -- product source manages its products, and etiquetado keeps the label
  -- readable whatever happens to the product.
  product_code_id uuid NOT NULL,
  etiquetado text NOT NULL,
  status text NOT NULL DEFAULT 'printed',
  ubicacion text,
  batch_id uuid NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The email of the person holding it, only while it is in a hand.
  holder text,
  CONSTRAINT stock_pieces_rack_iff_in_rack CHECK ((status = 'in_rack') = (ubicacion IS NOT NULL)),
  CONSTRAINT stock_pieces_status_check
    CHECK (status IN ('printed', 'in_rack', 'in_hand', 'sold', 'broken', 'cancelled')),
  CONSTRAINT stock_pieces_holder_iff_in_hand CHECK ((status = 'in_hand') = (holder IS NOT NULL)),
  CONSTRAINT stock_pieces_rack_fkey FOREIGN KEY (ubicacion)
    REFERENCES public.stock_racks (name) ON UPDATE CASCADE
);
CREATE INDEX stock_pieces_status_idx ON public.stock_pieces (status, etiquetado, ubicacion);
CREATE INDEX stock_pieces_batch_idx ON public.stock_pieces (batch_id);
CREATE INDEX stock_pieces_rack_idx ON public.stock_pieces (ubicacion);
CREATE INDEX stock_pieces_holder_idx ON public.stock_pieces (holder) WHERE holder IS NOT NULL;

CREATE TABLE public.stock_piece_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  piece_id bigint NOT NULL REFERENCES public.stock_pieces (id),
  action text NOT NULL,
  -- The rack it went into, or the one it left.
  ubicacion text,
  actor text NOT NULL,
  -- One per action on the phone. A request that is sent again after the signal
  -- drops finds its own event here, instead of looking like a duplicate scan.
  scan_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Only for corrections: the product before, and the product after.
  etiquetado_antes text,
  etiquetado text,
  --   rack_antes   the rack it left: picked_up, moved
  --   mano_antes   whose hand it left: taken, put_down, and sold or broken from a hand
  --   sin_escaneo  picked up from the rack window on a screen, not scanned
  rack_antes text,
  mano_antes text,
  sin_escaneo boolean NOT NULL DEFAULT false,
  -- Recorded at insert by snapshot_stock_places: names may be reused later.
  rack_antes_id bigint,
  area_antes text,
  rack_id bigint,
  area text,
  UNIQUE (piece_id, scan_id),
  CONSTRAINT stock_piece_events_action_check CHECK (action IN
    ('printed', 'reprinted', 'scanned_in', 'moved', 'sold', 'broken', 'returned', 'cancelled', 'corrected',
     'picked_up', 'taken', 'put_down'))
);
CREATE INDEX stock_piece_events_created_idx ON public.stock_piece_events (created_at);
CREATE INDEX stock_hand_event_idx ON public.stock_piece_events (piece_id, id DESC)
  WHERE action IN ('picked_up', 'taken');
CREATE INDEX stock_put_down_scan_idx ON public.stock_piece_events (scan_id) WHERE action = 'put_down';

-- Per-piece history alone cannot replay skipped pieces or detect changed lists.
CREATE TABLE private.stock_put_down_requests (
  scan_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  piece_ids bigint[] NOT NULL,
  rack text,
  answer jsonb NOT NULL
);

-- ----------------------------------------------------------------------------
-- 4. Functions. Bodies are copied verbatim from the latest migration that
-- defines each one (named above each); equivalence.sh compares them.
-- ----------------------------------------------------------------------------
-- Access contract consumers -------------------------------------------------
-- From 20261212000003_stock_pieces.sql
-- The caller's email if they hold the Stock permission; refuses otherwise.
CREATE FUNCTION private.stock_actor(p_action text, p_resource text) RETURNS text
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
DECLARE
  v_email constant text := auth.jwt() ->> 'email';
BEGIN
  IF v_email IS NULL OR NOT public.user_has_permission('stock', p_action, p_resource) THEN
    RAISE EXCEPTION 'Missing permission stock.%.%', p_action, p_resource USING ERRCODE = '42501';
  END IF;
  RETURN v_email;
END;
$$;

-- From 20261220000001_stock_product_interface.sql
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

-- Product interface: shared helper, then the two adapter functions. Here they
-- refuse to run: supabase/module/products/<source>.sql replaces both (same
-- signature) in the same installation transaction.
-- From 20261220000001_stock_product_interface.sql
-- Shared by every adapter: a typed text as a LIKE prefix, its wildcards literal.
CREATE FUNCTION private.stock_like_prefix(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(p_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

CREATE FUNCTION private.stock_product(p_id uuid)
RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Stock product source is not configured'
    USING ERRCODE = '55000',
      HINT = 'Install one with scripts/stock-db.sh install --product-source standalone|rhino';
END;
$$;

CREATE FUNCTION private.stock_product_search(p_query text, p_limit integer)
RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Stock product source is not configured'
    USING ERRCODE = '55000',
      HINT = 'Install one with scripts/stock-db.sh install --product-source standalone|rhino';
END;
$$;

-- From 20261220000001_stock_product_interface.sql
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

-- Manual counts ------------------------------------------------------------------
-- From 20261212000002_product_stock_permission_policies.sql
CREATE FUNCTION public.enforce_product_stock_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- From the signed token, not from user-editable metadata.
  caller_email constant text := auth.jwt() ->> 'email';
BEGIN
  -- The SQL editor and service_role are not app users.
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.unidades_2 IS NOT NULL
       OR NEW.contado_por_2 IS NOT NULL
       OR NEW.confirmado_por IS NOT NULL THEN
      RAISE EXCEPTION 'New stock rows cannot include a second count or a confirmation'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.etiquetado_por IS DISTINCT FROM caller_email
       OR NEW.ubicado_por IS DISTINCT FROM caller_email
       OR NEW.contado_por IS DISTINCT FROM caller_email THEN
      RAISE EXCEPTION 'Stock rows must be registered under your own email'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.confirmado_por IS DISTINCT FROM OLD.confirmado_por THEN
    IF NOT public.user_has_permission('stock', 'approve', 'inventory') THEN
      RAISE EXCEPTION 'Confirming stock requires the approve permission'
        USING ERRCODE = '42501';
    END IF;
    -- NULL removes the confirmation.
    IF NEW.confirmado_por IS NOT NULL
       AND NEW.confirmado_por IS DISTINCT FROM caller_email THEN
      RAISE EXCEPTION 'Stock can only be confirmed under your own email'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF (to_jsonb(NEW) - 'confirmado_por' - 'updated_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'confirmado_por' - 'updated_at') THEN
    IF NOT public.user_has_permission('stock', 'adjust_inventory', 'inventory') THEN
      RAISE EXCEPTION 'Editing stock requires the adjust_inventory permission'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.confirmado_por IS NOT NULL
       AND NOT public.user_has_permission('stock', 'approve', 'inventory') THEN
      RAISE EXCEPTION 'Editing confirmed stock requires the approve permission'
        USING ERRCODE = '42501';
    END IF;
    IF ((NEW.etiquetado, NEW.etiquetado_por) IS DISTINCT FROM (OLD.etiquetado, OLD.etiquetado_por)
        AND NEW.etiquetado_por IS DISTINCT FROM caller_email)
       OR ((NEW.ubicacion, NEW.ubicado_por) IS DISTINCT FROM (OLD.ubicacion, OLD.ubicado_por)
        AND NEW.ubicado_por IS DISTINCT FROM caller_email)
       OR ((NEW.unidades, NEW.contado_por) IS DISTINCT FROM (OLD.unidades, OLD.contado_por)
        AND NEW.contado_por IS DISTINCT FROM caller_email)
       OR ((NEW.unidades_2, NEW.contado_por_2) IS DISTINCT FROM (OLD.unidades_2, OLD.contado_por_2)
        AND NEW.contado_por_2 IS DISTINCT FROM caller_email) THEN
      RAISE EXCEPTION 'Stock changes must be recorded under your own email'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- From 20261219000001_stock_integrity.sql
-- The definer reads raw counts. Repeat the existing read policy and expose only
-- the caller's own numbers unless Rhino Access grants approval.
CREATE FUNCTION public.stock_manual_counts()
RETURNS TABLE (
  id uuid, etiquetado text, ubicacion text, unidades integer, unidades_2 integer,
  etiquetado_por text, ubicado_por text, contado_por text, contado_por_2 text,
  confirmado_por text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.id, s.etiquetado, s.ubicacion,
    CASE WHEN a.approve OR s.contado_por = a.email THEN s.unidades END,
    CASE WHEN a.approve OR s.contado_por_2 = a.email THEN s.unidades_2 END,
    s.etiquetado_por, s.ubicado_por, s.contado_por, s.contado_por_2,
    s.confirmado_por, s.created_at, s.updated_at
  FROM public.product_stock s
  CROSS JOIN (SELECT auth.jwt() ->> 'email' AS email,
    public.user_has_permission('stock', 'approve', 'inventory') AS approve) a
  WHERE auth.uid() IS NOT NULL AND public.current_user_hierarchy_level() >= 10;
$$;

-- From 20261219000001_stock_integrity.sql
-- Check the column targeted, even for a value identical to the existing one.
-- Only the trigger can assign the second counter, and only with a new submission.
CREATE FUNCTION private.check_stock_counter() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  caller_email constant text := auth.jwt() ->> 'email';
BEGIN
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  IF caller_email IS NULL OR (TG_ARGV[0] = 'first') <> (OLD.contado_por = caller_email) THEN
    RAISE EXCEPTION 'Counts must be independent' USING ERRCODE = '42501';
  END IF;
  IF TG_ARGV[0] = 'second' THEN
    NEW.contado_por_2 := caller_email;
  END IF;
  RETURN NEW;
END;
$$;

-- Racks and history --------------------------------------------------------------
-- From 20261214000001_stock_racks.sql
-- "a  14" -> "A 14", the same as scan_stock_piece_in(), and who changed it.
CREATE FUNCTION private.sign_stock_place() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.name := upper(btrim(regexp_replace(NEW.name, '\s+', ' ', 'g')));
  NEW.updated_by := coalesce(auth.jwt() ->> 'email', 'Rhino Stock');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- From 20261214000001_stock_racks.sql
-- The manual count types its racks by hand, so no key can carry the new name
-- there. SECURITY DEFINER: it is the same glass in the same place, not a new
-- count, so who counted it does not change.
CREATE FUNCTION private.rename_counted_rack() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.product_stock SET ubicacion = NEW.name
  WHERE upper(btrim(regexp_replace(ubicacion, '\s+', ' ', 'g'))) = OLD.name;
  RETURN NULL;
END;
$$;

-- From 20261219000002_stock_movements_and_review.sql

CREATE FUNCTION private.snapshot_stock_places() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.rack_antes IS NOT NULL THEN
    SELECT r.id, a.name INTO NEW.rack_antes_id, NEW.area_antes
    FROM public.stock_racks r JOIN public.stock_areas a ON a.id = r.area_id
    WHERE r.name = NEW.rack_antes FOR SHARE;
  END IF;
  IF NEW.ubicacion IS NOT NULL THEN
    SELECT r.id, a.name INTO NEW.rack_id, NEW.area
    FROM public.stock_racks r JOIN public.stock_areas a ON a.id = r.area_id
    WHERE r.name = NEW.ubicacion FOR SHARE;
  END IF;
  RETURN NEW;
END;
$$;

-- Labels and pieces ----------------------------------------------------------------
-- From 20261220000001_stock_product_interface.sql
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

-- From 20261212000003_stock_pieces.sql
CREATE FUNCTION public.reprint_stock_label(p_piece_id bigint, p_scan_id uuid)
RETURNS public.stock_pieces
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('print', 'labels');
  v_piece public.stock_pieces;
BEGIN
  SELECT * INTO v_piece FROM public.stock_pieces WHERE id = p_piece_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Label not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.stock_piece_events WHERE piece_id = p_piece_id AND scan_id = p_scan_id) THEN
    IF v_piece.status = 'cancelled' THEN
      RAISE EXCEPTION 'Label is cancelled' USING ERRCODE = '55000';
    END IF;
    INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, actor, scan_id)
    VALUES (p_piece_id, 'reprinted', v_piece.ubicacion, v_actor, p_scan_id);
  END IF;

  RETURN v_piece;
END;
$$;

-- From 20261212000003_stock_pieces.sql
CREATE FUNCTION public.cancel_stock_label(p_piece_id bigint, p_scan_id uuid)
RETURNS public.stock_pieces
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('print', 'labels');
  v_piece public.stock_pieces;
BEGIN
  SELECT * INTO v_piece FROM public.stock_pieces WHERE id = p_piece_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Label not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_piece.status <> 'cancelled' THEN
    IF v_piece.status <> 'printed' THEN
      RAISE EXCEPTION 'Label was already scanned' USING ERRCODE = '55000';
    END IF;
    UPDATE public.stock_pieces SET status = 'cancelled', updated_at = now()
    WHERE id = p_piece_id RETURNING * INTO v_piece;
    INSERT INTO public.stock_piece_events (piece_id, action, actor, scan_id)
    VALUES (p_piece_id, 'cancelled', v_actor, p_scan_id);
  END IF;

  RETURN v_piece;
END;
$$;

-- From 20261217000001_move_pieces.sql

-- As in 20261216000001_correct_stock_labels.sql, plus: a piece in somebody's
-- hand is put down in the rack without a question (receiving straight into a
-- rack), and a move records the rack it left.
CREATE OR REPLACE FUNCTION public.scan_stock_piece_in(p_piece_id bigint, p_rack text, p_scan_id uuid, p_confirm text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('scan', 'inventory');
  v_rack constant text := upper(btrim(regexp_replace(p_rack, '\s+', ' ', 'g')));
  v_piece public.stock_pieces;
  v_action text;
  v_result text;
  v_last jsonb;
BEGIN
  IF v_rack IS NULL OR length(v_rack) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'A rack name has 1 to 40 characters' USING ERRCODE = '22023';
  END IF;
  IF p_confirm NOT IN ('move', 'return') THEN
    RAISE EXCEPTION 'Unknown confirmation' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_piece FROM public.stock_pieces WHERE id = p_piece_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'unknown', 'piece', NULL, 'last', NULL);
  END IF;

  -- This same scan, sent again: answer what it did the first time.
  SELECT action INTO v_action
  FROM public.stock_piece_events
  WHERE piece_id = p_piece_id AND scan_id = p_scan_id;

  IF NOT FOUND THEN
    v_action := CASE
      WHEN v_piece.status = 'printed' THEN 'scanned_in'
      WHEN v_piece.status = 'in_hand' THEN 'put_down'
      WHEN v_piece.status = 'in_rack' AND v_piece.ubicacion <> v_rack AND p_confirm = 'move' THEN 'moved'
      WHEN v_piece.status IN ('sold', 'broken') AND p_confirm = 'return' THEN 'returned'
    END;

    IF v_action IS NOT NULL THEN
      INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, rack_antes, mano_antes, actor, scan_id)
      VALUES (p_piece_id, v_action, v_rack,
        CASE WHEN v_action = 'moved' THEN v_piece.ubicacion END,
        v_piece.holder, v_actor, p_scan_id);
      UPDATE public.stock_pieces SET status = 'in_rack', ubicacion = v_rack, holder = NULL, updated_at = now()
      WHERE id = p_piece_id RETURNING * INTO v_piece;
    END IF;
  END IF;

  v_result := CASE
    WHEN v_action = 'scanned_in' THEN 'added'
    WHEN v_action IS NOT NULL THEN v_action
    WHEN v_piece.status = 'cancelled' THEN 'cancelled'
    WHEN v_piece.status <> 'in_rack' THEN 'already_out'
    WHEN v_piece.ubicacion = v_rack THEN 'duplicate_same_rack'
    ELSE 'duplicate_other_rack'
  END;

  -- What the alert shows: who put it where it is. A reprint or a corrected
  -- product does not move it.
  SELECT jsonb_build_object('action', action, 'ubicacion', ubicacion, 'actor', actor, 'created_at', created_at)
  INTO v_last
  FROM public.stock_piece_events
  WHERE piece_id = p_piece_id AND action NOT IN ('reprinted', 'corrected')
  ORDER BY id DESC
  LIMIT 1;

  RETURN jsonb_build_object('result', v_result, 'piece', to_jsonb(v_piece), 'last', v_last);
END;
$$;

-- From 20261217000001_move_pieces.sql
-- Salida -------------------------------------------------------------------------------

-- As in 20261212000003_stock_pieces.sql, plus: a piece in a hand leaves the
-- stock from that hand, which the history records.
CREATE OR REPLACE FUNCTION public.scan_stock_pieces_out(p_piece_ids bigint[], p_reason text, p_scan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('scan', 'inventory');
  v_ids constant bigint[] := ARRAY(
    SELECT DISTINCT wanted FROM pg_catalog.unnest(p_piece_ids) wanted WHERE wanted IS NOT NULL ORDER BY wanted);
  v_pending bigint[];
  v_pieces jsonb;
  v_conflict boolean;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('sold', 'broken') THEN
    RAISE EXCEPTION 'Unknown reason' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Between 1 and 200 pieces per list' USING ERRCODE = '22023';
  END IF;

  -- Always in number order, so two lists that share pieces cannot deadlock.
  PERFORM 1 FROM public.stock_pieces WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;

  -- Pieces this same list already took out (a retry) are done, not a problem.
  v_pending := ARRAY(
    SELECT wanted FROM pg_catalog.unnest(v_ids) wanted
    WHERE NOT EXISTS (
      SELECT 1 FROM public.stock_piece_events
      WHERE piece_id = wanted AND scan_id = p_scan_id AND action = p_reason));

  SELECT
    jsonb_agg(jsonb_build_object(
      'id', checked.id, 'etiquetado', checked.etiquetado, 'status', checked.status,
      'ubicacion', checked.ubicacion, 'problem', checked.problem) ORDER BY checked.id),
    bool_or(checked.problem IS NOT NULL)
  INTO v_pieces, v_conflict
  FROM (
    SELECT wanted AS id, piece.etiquetado, piece.status, piece.ubicacion,
      CASE
        WHEN piece.id IS NULL THEN 'unknown'
        WHEN wanted <> ALL (v_pending) THEN NULL
        WHEN piece.status = 'cancelled' THEN 'cancelled'
        WHEN piece.status IN ('sold', 'broken') THEN 'already_out'
      END AS problem
    FROM pg_catalog.unnest(v_ids) wanted
    LEFT JOIN public.stock_pieces piece ON piece.id = wanted
  ) checked;

  IF v_conflict THEN
    RETURN jsonb_build_object('result', 'conflict', 'pieces', v_pieces);
  END IF;

  INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, mano_antes, actor, scan_id)
  SELECT id, p_reason, ubicacion, holder, v_actor, p_scan_id
  FROM public.stock_pieces WHERE id = ANY (v_pending) ORDER BY id;

  UPDATE public.stock_pieces SET status = p_reason, ubicacion = NULL, holder = NULL, updated_at = now()
  WHERE id = ANY (v_pending);

  RETURN jsonb_build_object('result', 'saved', 'pieces', (
    SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'etiquetado', etiquetado, 'status', status, 'ubicacion', ubicacion, 'problem', NULL) ORDER BY id)
    FROM public.stock_pieces WHERE id = ANY (v_ids)));
END;
$$;

-- From 20261220000001_stock_product_interface.sql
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

-- From 20261219000001_stock_integrity.sql

-- Use the same batch lock as print_stock_labels. A failed placement rolls back
-- the print too. A replay cannot move the piece again, even after a handover.
CREATE FUNCTION public.register_stock_piece(
  p_product_code_id uuid, p_rack text, p_request_id uuid, p_placement_id uuid
) RETURNS public.stock_pieces
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('print', 'labels');
  v_piece public.stock_pieces;
  v_scan jsonb;
BEGIN
  PERFORM private.stock_actor('scan', 'inventory');
  IF p_request_id IS NULL OR p_placement_id IS NULL OR p_product_code_id IS NULL OR p_rack IS NULL THEN
    RAISE EXCEPTION 'Incomplete registration' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));
  SELECT * INTO v_piece FROM public.stock_pieces WHERE batch_id = p_request_id ORDER BY id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_piece.created_by <> v_actor OR v_piece.product_code_id <> p_product_code_id OR NOT EXISTS (
      SELECT 1 FROM public.stock_piece_events
      WHERE piece_id = v_piece.id AND scan_id = p_placement_id AND actor = v_actor
        AND action = 'scanned_in' AND ubicacion = p_rack
    ) THEN
      RAISE EXCEPTION 'Registration differs from the original' USING ERRCODE = '55000';
    END IF;
    RETURN v_piece;
  END IF;

  PERFORM 1 FROM public.stock_racks WHERE name = p_rack FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rack no longer exists' USING ERRCODE = '23503';
  END IF;
  SELECT * INTO STRICT v_piece FROM public.print_stock_labels(p_product_code_id, 1, p_request_id);
  v_scan := public.scan_stock_piece_in(v_piece.id, p_rack, p_placement_id);
  IF v_scan ->> 'result' IS DISTINCT FROM 'added' THEN
    RAISE EXCEPTION 'Placement failed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT v_piece FROM public.stock_pieces WHERE id = v_piece.id;
  RETURN v_piece;
END;
$$;

-- From 20261219000001_stock_integrity.sql
CREATE FUNCTION public.pick_up_stock_pieces(p_piece_ids bigint[], p_scan_id uuid, p_scanned boolean DEFAULT true,
  p_rack_id bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('scan', 'inventory');
  v_ids constant bigint[] := ARRAY(
    SELECT DISTINCT wanted FROM pg_catalog.unnest(p_piece_ids) wanted WHERE wanted IS NOT NULL ORDER BY wanted);
  v_id bigint;
  v_piece public.stock_pieces;
  v_event public.stock_piece_events;
  v_result text;
  v_rack text;
  v_mano text;
  v_answers jsonb := '[]'::jsonb;
BEGIN
  IF p_scan_id IS NULL OR p_scanned IS NULL THEN
    RAISE EXCEPTION 'A scan id is required' USING ERRCODE = '22023';
  END IF;
  IF NOT p_scanned AND p_rack_id IS NULL THEN
    RAISE EXCEPTION 'Screen pickups require a rack' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Between 1 and 200 pieces per list' USING ERRCODE = '22023';
  END IF;

  -- Always in number order, so two lists that share pieces cannot deadlock.
  PERFORM 1 FROM public.stock_pieces WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;

  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO v_piece FROM public.stock_pieces WHERE id = v_id;
    IF NOT FOUND THEN
      v_answers := v_answers || jsonb_build_object(
        'id', v_id, 'etiquetado', NULL, 'result', 'unknown', 'rack', NULL, 'mano', NULL);
      CONTINUE;
    END IF;

    -- This same request, sent again after a lost answer: as the first time.
    SELECT * INTO v_event FROM public.stock_piece_events
    WHERE piece_id = v_id AND scan_id = p_scan_id AND action IN ('picked_up', 'taken');

    IF FOUND THEN
      v_result := v_event.action;
      v_rack := v_event.rack_antes;
      v_mano := v_event.mano_antes;
    ELSE
      v_rack := v_piece.ubicacion;
      v_mano := v_piece.holder;
      v_result := CASE
        -- Compare the actual rack under the piece lock, including name reuse.
        WHEN v_piece.status = 'in_rack' AND NOT p_scanned AND NOT EXISTS (
          SELECT 1 FROM public.stock_racks WHERE id = p_rack_id AND name = v_piece.ubicacion
        ) THEN 'changed_rack'
        WHEN v_piece.status = 'in_rack' THEN 'picked_up'
        WHEN v_piece.status = 'in_hand' AND v_piece.holder = v_actor THEN 'in_your_hand'
        WHEN v_piece.status = 'in_hand' AND NOT p_scanned THEN 'held_by_other'
        WHEN v_piece.status = 'in_hand' THEN 'taken'
        WHEN v_piece.status = 'printed' THEN 'not_in_stock'
        WHEN v_piece.status = 'cancelled' THEN 'cancelled'
        ELSE 'already_out'
      END;

      IF v_result IN ('picked_up', 'taken') THEN
        INSERT INTO public.stock_piece_events (piece_id, action, rack_antes, mano_antes, actor, scan_id, sin_escaneo)
        VALUES (v_id, v_result, v_piece.ubicacion, v_piece.holder, v_actor, p_scan_id, NOT p_scanned);
        UPDATE public.stock_pieces SET status = 'in_hand', ubicacion = NULL, holder = v_actor, updated_at = now()
        WHERE id = v_id;
      END IF;
    END IF;

    v_answers := v_answers || jsonb_build_object(
      'id', v_id, 'etiquetado', v_piece.etiquetado, 'result', v_result, 'rack', v_rack, 'mano', v_mano);
  END LOOP;

  RETURN jsonb_build_object('pieces', v_answers);
END;
$$;

-- From 20261219000002_stock_movements_and_review.sql
CREATE OR REPLACE FUNCTION public.put_down_stock_pieces(p_piece_ids bigint[], p_rack text, p_scan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('scan', 'inventory');
  v_rack constant text := upper(btrim(regexp_replace(p_rack, '\s+', ' ', 'g')));
  v_ids constant bigint[] := ARRAY(
    SELECT DISTINCT wanted FROM pg_catalog.unnest(p_piece_ids) wanted WHERE wanted IS NOT NULL ORDER BY wanted);
  v_prior private.stock_put_down_requests;
  v_id bigint;
  v_piece public.stock_pieces;
  v_to text;
  v_result text;
  v_answers jsonb := '[]'::jsonb;
  v_response jsonb;
BEGIN
  IF p_scan_id IS NULL OR cardinality(v_ids) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'A scan id and 1 to 200 pieces are required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_scan_id::text, 0));
  SELECT * INTO v_prior FROM private.stock_put_down_requests WHERE scan_id = p_scan_id;
  IF FOUND THEN
    IF v_prior.actor_id IS DISTINCT FROM auth.uid() OR v_prior.piece_ids <> v_ids
       OR v_prior.rack IS DISTINCT FROM v_rack THEN
      RAISE EXCEPTION 'Put-down request changed' USING ERRCODE = '55000';
    END IF;
    RETURN v_prior.answer;
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_piece_events WHERE scan_id = p_scan_id AND action = 'put_down') THEN
    RAISE EXCEPTION 'Cannot verify a legacy put-down' USING ERRCODE = '55000';
  END IF;

  PERFORM 1 FROM public.stock_pieces WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
  IF v_rack IS NOT NULL THEN
    PERFORM 1 FROM public.stock_racks WHERE name = v_rack FOR SHARE;
    IF NOT FOUND THEN
      v_response := jsonb_build_object('result', 'unknown_rack', 'pieces', '[]'::jsonb);
    END IF;
  END IF;

  IF v_response IS NULL THEN
    FOREACH v_id IN ARRAY v_ids LOOP
      SELECT * INTO v_piece FROM public.stock_pieces WHERE id = v_id;
      v_to := NULL;
      IF NOT FOUND THEN
        v_result := 'unknown';
      ELSIF v_piece.status <> 'in_hand' OR v_piece.holder <> v_actor THEN
        v_result := 'not_in_your_hand';
      ELSE
        v_to := v_rack;
        IF v_to IS NULL THEN
          -- Resolve only the latest pickup, even through handovers. A missing
          -- rack must never fall back to an earlier pickup or a recycled name.
          SELECT name INTO v_to FROM public.stock_racks WHERE id = (
            SELECT rack_antes_id FROM public.stock_piece_events
            WHERE piece_id = v_id AND action = 'picked_up' ORDER BY id DESC LIMIT 1
          ) FOR SHARE;
        END IF;
        IF v_to IS NULL THEN
          v_result := 'no_rack';
        ELSE
          INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, mano_antes, actor, scan_id)
          VALUES (v_id, 'put_down', v_to, v_piece.holder, v_actor, p_scan_id);
          UPDATE public.stock_pieces SET status = 'in_rack', ubicacion = v_to, holder = NULL, updated_at = now()
          WHERE id = v_id;
          v_result := 'put_down';
        END IF;
      END IF;
      v_answers := v_answers || jsonb_build_object(
        'id', v_id, 'etiquetado', v_piece.etiquetado, 'result', v_result, 'ubicacion', v_to);
    END LOOP;
    v_response := jsonb_build_object('result', 'saved', 'pieces', v_answers);
  END IF;
  INSERT INTO private.stock_put_down_requests VALUES (p_scan_id, auth.uid(), v_ids, v_rack, v_response);
  RETURN v_response;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Views. security_invoker: the table policies decide who sees what.
-- ----------------------------------------------------------------------------
-- Pieces per product and place, counted here because the API returns at most
-- 1000 rows per request. Pieces in a hand count with no rack and their holder.
CREATE VIEW public.stock_piece_counts WITH (security_invoker = true) AS
SELECT etiquetado, ubicacion, count(*)::integer AS piezas, holder
FROM public.stock_pieces
WHERE status IN ('in_rack', 'in_hand')
GROUP BY etiquetado, ubicacion, holder;

-- Include historical filter choices even after a rack or area disappears.
CREATE VIEW public.stock_movement_places WITH (security_invoker = true) AS
  SELECT a.name AS area, r.name AS rack
    FROM public.stock_areas a LEFT JOIN public.stock_racks r ON r.area_id = a.id
  UNION SELECT area, ubicacion FROM public.stock_piece_events WHERE ubicacion IS NOT NULL
  UNION SELECT area_antes, rack_antes FROM public.stock_piece_events WHERE rack_antes IS NOT NULL;

CREATE VIEW public.stock_movement_people WITH (security_invoker = true) AS
  SELECT actor AS email FROM public.stock_piece_events
  UNION SELECT mano_antes FROM public.stock_piece_events WHERE mano_antes IS NOT NULL;

-- One acquisition per held piece. Corrections and reprints do not reset its age.
CREATE VIEW public.stock_hand_pieces WITH (security_invoker = true) AS
  SELECT p.id, p.etiquetado, p.holder, e.rack_antes, e.mano_antes, coalesce(e.created_at, p.updated_at) AS since
  FROM public.stock_pieces p
  LEFT JOIN LATERAL (
    SELECT rack_antes, mano_antes, created_at FROM public.stock_piece_events
    WHERE piece_id = p.id AND action IN ('picked_up', 'taken') ORDER BY id DESC LIMIT 1
  ) e ON true
  WHERE p.status = 'in_hand';
CREATE VIEW public.stock_hands WITH (security_invoker = true) AS
  SELECT holder AS email, count(*) AS pieces, min(since) AS since FROM public.stock_hand_pieces GROUP BY holder;

-- ----------------------------------------------------------------------------
-- 6. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER update_inventory_updated_at BEFORE UPDATE ON public.product_stock
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER enforce_product_stock_permissions
  BEFORE INSERT OR UPDATE ON public.product_stock
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_product_stock_permissions();
CREATE TRIGGER check_stock_first_counter BEFORE UPDATE OF unidades ON public.product_stock
  FOR EACH ROW EXECUTE FUNCTION private.check_stock_counter('first');
CREATE TRIGGER check_stock_second_counter BEFORE UPDATE OF unidades_2 ON public.product_stock
  FOR EACH ROW EXECUTE FUNCTION private.check_stock_counter('second');
CREATE TRIGGER sign_stock_area BEFORE INSERT OR UPDATE ON public.stock_areas
  FOR EACH ROW EXECUTE FUNCTION private.sign_stock_place();
CREATE TRIGGER sign_stock_rack BEFORE INSERT OR UPDATE ON public.stock_racks
  FOR EACH ROW EXECUTE FUNCTION private.sign_stock_place();
CREATE TRIGGER rename_counted_rack AFTER UPDATE ON public.stock_racks
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION private.rename_counted_rack();
CREATE TRIGGER snapshot_stock_places BEFORE INSERT ON public.stock_piece_events
  FOR EACH ROW EXECUTE FUNCTION private.snapshot_stock_places();

-- ----------------------------------------------------------------------------
-- 7. Row level security
-- ----------------------------------------------------------------------------
ALTER TABLE public.product_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_racks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_piece_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.stock_put_down_requests ENABLE ROW LEVEL SECURITY;

-- Manual counts: any role reads (through stock_manual_counts, which masks the
-- counts); writes follow the Stock permissions, plus the trigger above.
CREATE POLICY "Users with a role can view stock"
  ON public.product_stock FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10);
CREATE POLICY "Stock create permission can insert"
  ON public.product_stock FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.user_has_permission('stock', 'create', 'inventory')));
CREATE POLICY "Stock adjust or approve permission can update"
  ON public.product_stock FOR UPDATE TO authenticated
  USING (
    (SELECT public.user_has_permission('stock', 'adjust_inventory', 'inventory'))
    OR (SELECT public.user_has_permission('stock', 'approve', 'inventory'))
  )
  WITH CHECK (
    (SELECT public.user_has_permission('stock', 'adjust_inventory', 'inventory'))
    OR (SELECT public.user_has_permission('stock', 'approve', 'inventory'))
  );
CREATE POLICY "Stock delete permission can delete"
  ON public.product_stock FOR DELETE TO authenticated
  USING ((SELECT public.user_has_permission('stock', 'delete', 'inventory')));

CREATE POLICY "Users with a role can view pieces"
  ON public.stock_pieces FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10);
CREATE POLICY "Users with a role can view piece history"
  ON public.stock_piece_events FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10);

-- Scanning needs the list, also for a person who has the permission but no role.
CREATE POLICY "Users with a role or who scan can view areas"
  ON public.stock_areas FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10
    OR (SELECT public.user_has_permission('stock', 'scan', 'inventory')));
CREATE POLICY "Users with a role or who scan can view racks"
  ON public.stock_racks FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10
    OR (SELECT public.user_has_permission('stock', 'scan', 'inventory')));
CREATE POLICY "Rack permission can change areas"
  ON public.stock_areas FOR ALL TO authenticated
  USING ((SELECT public.user_has_permission('stock', 'manage', 'racks')))
  WITH CHECK ((SELECT public.user_has_permission('stock', 'manage', 'racks')));
CREATE POLICY "Rack permission can change racks"
  ON public.stock_racks FOR ALL TO authenticated
  USING ((SELECT public.user_has_permission('stock', 'manage', 'racks')))
  WITH CHECK ((SELECT public.user_has_permission('stock', 'manage', 'racks')));

-- ----------------------------------------------------------------------------
-- 8. Privileges. Explicit, so the result is the same whatever the project's
-- default privileges are. Nothing for anon or service_role; signed-in users
-- read through RLS and change pieces only through the functions above.
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.product_stock, public.stock_areas, public.stock_racks,
  public.stock_pieces, public.stock_piece_events, public.stock_piece_counts,
  public.stock_movement_places, public.stock_movement_people, public.stock_hand_pieces,
  public.stock_hands, private.stock_put_down_requests
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.stock_pieces_id_seq, public.stock_piece_events_id_seq,
  public.stock_areas_id_seq, public.stock_racks_id_seq
  FROM PUBLIC, anon, authenticated, service_role;

-- Counts are read through stock_manual_counts(); the base table exposes only
-- the id and the version (updated_at) used for conditional updates.
GRANT SELECT (id, updated_at), DELETE,
  INSERT (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por),
  UPDATE (etiquetado, ubicacion, unidades, unidades_2, etiquetado_por, ubicado_por, confirmado_por)
  ON public.product_stock TO authenticated;
GRANT SELECT ON public.stock_pieces, public.stock_piece_events TO authenticated;
-- Only these columns: the trigger writes who and when.
GRANT SELECT, DELETE, INSERT (name), UPDATE (name) ON public.stock_areas TO authenticated;
GRANT SELECT, DELETE, INSERT (name, area_id), UPDATE (name, area_id) ON public.stock_racks TO authenticated;
GRANT SELECT ON public.stock_piece_counts, public.stock_hand_pieces, public.stock_hands,
  public.stock_movement_places, public.stock_movement_people TO authenticated;

REVOKE ALL ON FUNCTION
  private.stock_actor(text, text),
  private.stock_check_product_reader(),
  private.stock_like_prefix(text),
  private.stock_product(uuid),
  private.stock_product_search(text, integer),
  private.check_stock_counter(),
  private.sign_stock_place(),
  private.rename_counted_rack(),
  private.snapshot_stock_places(),
  public.enforce_product_stock_permissions()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.search_stock_products(text, integer),
  public.stock_manual_counts(),
  public.print_stock_labels(uuid, integer, uuid),
  public.reprint_stock_label(bigint, uuid),
  public.cancel_stock_label(bigint, uuid),
  public.scan_stock_piece_in(bigint, text, uuid, text),
  public.scan_stock_pieces_out(bigint[], text, uuid),
  public.correct_stock_piece_product(bigint, uuid, uuid),
  public.register_stock_piece(uuid, text, uuid, uuid),
  public.pick_up_stock_pieces(bigint[], uuid, boolean, bigint),
  public.put_down_stock_pieces(bigint[], text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.search_stock_products(text, integer),
  public.stock_manual_counts(),
  public.print_stock_labels(uuid, integer, uuid),
  public.reprint_stock_label(bigint, uuid),
  public.cancel_stock_label(bigint, uuid),
  public.scan_stock_piece_in(bigint, text, uuid, text),
  public.scan_stock_pieces_out(bigint[], text, uuid),
  public.correct_stock_piece_product(bigint, uuid, uuid),
  public.register_stock_piece(uuid, text, uuid, uuid),
  public.pick_up_stock_pieces(bigint[], uuid, boolean, bigint),
  public.put_down_stock_pieces(bigint[], text, uuid)
  TO authenticated;

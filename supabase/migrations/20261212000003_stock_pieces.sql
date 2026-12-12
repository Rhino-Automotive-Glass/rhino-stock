-- QR labels, step 1. NOT applied in production yet. Run it by hand in the
-- Supabase SQL editor, before deploying the app version that prints labels.
-- It only adds things; the app that is live today does not notice.
--
-- One row per labelled piece of glass, and its history. The app can read both
-- tables but never write to them: every change goes through the functions
-- below, which check the permission, lock the piece and record who did it.
-- That is what stops two phones from adding the same piece at the same time.
--
--   permission            who                           allows
--   stock.print.labels    super_admin, admin, editor    print, reprint, cancel
--   stock.scan.inventory  super_admin, admin, editor    scan in, move, out, return

BEGIN;

CREATE TABLE public.stock_pieces (
  -- The number printed on the label and inside its QR code.
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- No foreign key: Rhino Code manages its products freely, and etiquetado
  -- keeps the label readable whatever happens to the product.
  product_code_id uuid NOT NULL,
  etiquetado text NOT NULL,
  status text NOT NULL DEFAULT 'printed'
    CHECK (status IN ('printed', 'in_rack', 'sold', 'broken', 'cancelled')),
  ubicacion text,
  batch_id uuid NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_pieces_rack_iff_in_rack CHECK ((status = 'in_rack') = (ubicacion IS NOT NULL))
);

CREATE INDEX stock_pieces_status_idx ON public.stock_pieces (status, etiquetado, ubicacion);
CREATE INDEX stock_pieces_batch_idx ON public.stock_pieces (batch_id);

CREATE TABLE public.stock_piece_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  piece_id bigint NOT NULL REFERENCES public.stock_pieces (id),
  action text NOT NULL CHECK (action IN
    ('printed', 'reprinted', 'scanned_in', 'moved', 'sold', 'broken', 'returned', 'cancelled')),
  -- The rack it went into, or the one it left.
  ubicacion text,
  actor text NOT NULL,
  -- One per action on the phone. A request that is sent again after the signal
  -- drops finds its own event here, instead of looking like a duplicate scan.
  scan_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (piece_id, scan_id)
);

ALTER TABLE public.stock_pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_piece_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users with a role can view pieces"
  ON public.stock_pieces FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10);

CREATE POLICY "Users with a role can view piece history"
  ON public.stock_piece_events FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10);

REVOKE ALL ON public.stock_pieces, public.stock_piece_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stock_pieces, public.stock_piece_events TO authenticated;
REVOKE ALL ON SEQUENCE public.stock_pieces_id_seq, public.stock_piece_events_id_seq FROM PUBLIC, anon, authenticated;

-- Pieces per product and rack, counted here because the API returns at most
-- 1000 rows per request. security_invoker: the policies above decide who sees it.
CREATE VIEW public.stock_piece_counts WITH (security_invoker = true) AS
SELECT etiquetado, ubicacion, count(*)::integer AS piezas
FROM public.stock_pieces
WHERE status = 'in_rack'
GROUP BY etiquetado, ubicacion;

REVOKE ALL ON public.stock_piece_counts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stock_piece_counts TO authenticated;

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

CREATE FUNCTION public.print_stock_labels(p_product_code_id uuid, p_quantity integer, p_batch_id uuid)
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
    SELECT nullif(product_code_data ->> 'generated', '') INTO v_code
    FROM public.product_codes
    WHERE id = p_product_code_id AND status = 'active';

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

-- Puts a piece in a rack, or says why not:
--   added, moved, returned                      saved
--   duplicate_same_rack, duplicate_other_rack   already in stock
--   already_out, cancelled, unknown             sold or broken; cancelled; not ours
-- p_confirm 'move' or 'return' is what the person chose after an alert.
CREATE FUNCTION public.scan_stock_piece_in(p_piece_id bigint, p_rack text, p_scan_id uuid, p_confirm text DEFAULT NULL)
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
      WHEN v_piece.status = 'in_rack' AND v_piece.ubicacion <> v_rack AND p_confirm = 'move' THEN 'moved'
      WHEN v_piece.status IN ('sold', 'broken') AND p_confirm = 'return' THEN 'returned'
    END;

    IF v_action IS NOT NULL THEN
      UPDATE public.stock_pieces SET status = 'in_rack', ubicacion = v_rack, updated_at = now()
      WHERE id = p_piece_id RETURNING * INTO v_piece;
      INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, actor, scan_id)
      VALUES (p_piece_id, v_action, v_rack, v_actor, p_scan_id);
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

  -- What the alert shows: who put it where it is. A reprint changes nothing.
  SELECT jsonb_build_object('action', action, 'ubicacion', ubicacion, 'actor', actor, 'created_at', created_at)
  INTO v_last
  FROM public.stock_piece_events
  WHERE piece_id = p_piece_id AND action <> 'reprinted'
  ORDER BY id DESC
  LIMIT 1;

  RETURN jsonb_build_object('result', v_result, 'piece', to_jsonb(v_piece), 'last', v_last);
END;
$$;

-- Takes a list of pieces out of stock: all of them, or none if any has a problem.
CREATE FUNCTION public.scan_stock_pieces_out(p_piece_ids bigint[], p_reason text, p_scan_id uuid)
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

  INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, actor, scan_id)
  SELECT id, p_reason, ubicacion, v_actor, p_scan_id
  FROM public.stock_pieces WHERE id = ANY (v_pending) ORDER BY id;

  UPDATE public.stock_pieces SET status = p_reason, ubicacion = NULL, updated_at = now()
  WHERE id = ANY (v_pending);

  RETURN jsonb_build_object('result', 'saved', 'pieces', (
    SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'etiquetado', etiquetado, 'status', status, 'ubicacion', ubicacion, 'problem', NULL) ORDER BY id)
    FROM public.stock_pieces WHERE id = ANY (v_ids)));
END;
$$;

REVOKE ALL ON FUNCTION private.stock_actor(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION
  public.print_stock_labels(uuid, integer, uuid),
  public.reprint_stock_label(bigint, uuid),
  public.cancel_stock_label(bigint, uuid),
  public.scan_stock_piece_in(bigint, text, uuid, text),
  public.scan_stock_pieces_out(bigint[], text, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION
  public.print_stock_labels(uuid, integer, uuid),
  public.reprint_stock_label(bigint, uuid),
  public.cancel_stock_label(bigint, uuid),
  public.scan_stock_piece_in(bigint, text, uuid, text),
  public.scan_stock_pieces_out(bigint[], text, uuid)
  TO authenticated;

-- Permissions live in the tables Rhino Access owns. user_has_permission() has
-- no super_admin bypass, so every role that gets one is listed.
INSERT INTO public.permissions (app, action, resource, display_name, description)
VALUES
  ('stock', 'print', 'labels', 'Print QR Labels', 'Print, reprint and cancel QR labels for pieces'),
  ('stock', 'scan', 'inventory', 'Scan Pieces', 'Scan pieces into racks and out of stock')
ON CONFLICT (app, action, resource) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON p.app = 'stock' AND (p.action, p.resource) IN (('print', 'labels'), ('scan', 'inventory'))
WHERE r.name IN ('super_admin', 'admin', 'editor')
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Abort, and undo everything above, if the grants are not exactly those.
DO $$
DECLARE
  v_grants text;
BEGIN
  SELECT string_agg(r.name || ':' || p.action, ' ' ORDER BY r.name COLLATE "C", p.action COLLATE "C")
  INTO v_grants
  FROM public.role_permissions rp
  JOIN public.roles r ON r.id = rp.role_id
  JOIN public.permissions p ON p.id = rp.permission_id
  WHERE p.app = 'stock' AND (p.action, p.resource) IN (('print', 'labels'), ('scan', 'inventory'));

  IF v_grants IS DISTINCT FROM
    'admin:print admin:scan editor:print editor:scan super_admin:print super_admin:scan' THEN
    RAISE EXCEPTION 'Unexpected QR label grants: %', v_grants;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Rollback. This deletes every piece and its history, so only use it before
-- real labels are printed, and after going back to the previous app version:
-- BEGIN;
-- DROP FUNCTION public.print_stock_labels(uuid, integer, uuid);
-- DROP FUNCTION public.reprint_stock_label(bigint, uuid);
-- DROP FUNCTION public.cancel_stock_label(bigint, uuid);
-- DROP FUNCTION public.scan_stock_piece_in(bigint, text, uuid, text);
-- DROP FUNCTION public.scan_stock_pieces_out(bigint[], text, uuid);
-- DROP FUNCTION private.stock_actor(text, text);
-- DROP VIEW public.stock_piece_counts;
-- DROP TABLE public.stock_piece_events;
-- DROP TABLE public.stock_pieces;
-- DELETE FROM public.permissions
-- WHERE app = 'stock' AND (action, resource) IN (('print', 'labels'), ('scan', 'inventory'));
-- COMMIT;

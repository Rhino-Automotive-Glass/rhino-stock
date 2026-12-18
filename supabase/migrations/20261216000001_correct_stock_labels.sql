-- Correcting the product of a label (asked for on 2026-12-16).
--
-- Applied by hand in the Supabase SQL editor, after 20261214000001_stock_racks.sql.
-- Applied in production on 2026-12-16.
-- Never with `supabase db push`.
--
-- A label printed for the wrong product can be corrected by whoever prints
-- labels (stock.print.labels: super_admin, admin, editor), while it is free or
-- in a rack. Every correction is in the piece's history with both products.

BEGIN;

ALTER TABLE public.stock_piece_events DROP CONSTRAINT stock_piece_events_action_check;
ALTER TABLE public.stock_piece_events ADD CONSTRAINT stock_piece_events_action_check CHECK (action IN
  ('printed', 'reprinted', 'scanned_in', 'moved', 'sold', 'broken', 'returned', 'cancelled', 'corrected'));

-- Only for corrections: the product before, and the product after.
ALTER TABLE public.stock_piece_events
  ADD COLUMN etiquetado_antes text,
  ADD COLUMN etiquetado text;

-- Changes the product of a label, or says why not:
--   corrected        saved (also when this same correction is sent again)
--   unchanged        it already was that product; nothing written
--   not_correctable  sold, broken or cancelled
--   unknown          no such label
-- A product that is missing or archived raises P0002, as printing does.
CREATE FUNCTION public.correct_stock_piece_product(p_piece_id bigint, p_product_code_id uuid, p_scan_id uuid)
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

  IF v_piece.status NOT IN ('printed', 'in_rack') THEN
    RETURN jsonb_build_object('result', 'not_correctable', 'piece', to_jsonb(v_piece));
  END IF;

  SELECT nullif(product_code_data ->> 'generated', '') INTO v_code
  FROM public.product_codes
  WHERE id = p_product_code_id AND status = 'active';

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

-- The same as in 20261212000003_stock_pieces.sql, except that the alert for a
-- piece already in stock does not show a correction as the last thing done.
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

REVOKE ALL ON FUNCTION public.correct_stock_piece_product(bigint, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.correct_stock_piece_product(bigint, uuid, uuid) TO authenticated;

COMMIT;

-- Check (read-only):
-- SELECT pg_get_functiondef('public.correct_stock_piece_product(bigint, uuid, uuid)'::regprocedure);
-- SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'stock_piece_events_action_check';
--
-- Undo (only before anything was corrected):
-- BEGIN;
-- DROP FUNCTION public.correct_stock_piece_product(bigint, uuid, uuid);
-- ALTER TABLE public.stock_piece_events DROP COLUMN etiquetado_antes, DROP COLUMN etiquetado;
-- ALTER TABLE public.stock_piece_events DROP CONSTRAINT stock_piece_events_action_check;
-- ALTER TABLE public.stock_piece_events ADD CONSTRAINT stock_piece_events_action_check CHECK (action IN
--   ('printed', 'reprinted', 'scanned_in', 'moved', 'sold', 'broken', 'returned', 'cancelled'));
-- then run the scan_stock_piece_in definition from 20261212000003_stock_pieces.sql with CREATE OR REPLACE.
-- COMMIT;

-- Protect blind counts and make rack writes atomic.
--
-- Applied by hand in the Supabase SQL editor, before deploying the matching app,
-- after 20261217000001_move_pieces.sql. Never with `supabase db push`.
-- Confirmed present in production on 2026-12-19.
BEGIN;

-- A caller may still use the existing RLS policies and attribution trigger for
-- writes, but may only read the id for filtering and RETURNING on the base table.
REVOKE ALL ON public.product_stock FROM PUBLIC, anon, authenticated;
GRANT SELECT (id), DELETE,
  INSERT (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por),
  UPDATE (etiquetado, ubicacion, unidades, unidades_2, etiquetado_por, ubicado_por, confirmado_por)
  ON public.product_stock TO authenticated;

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
REVOKE ALL ON FUNCTION private.check_stock_counter() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER check_stock_first_counter BEFORE UPDATE OF unidades ON public.product_stock
  FOR EACH ROW EXECUTE FUNCTION private.check_stock_counter('first');
CREATE TRIGGER check_stock_second_counter BEFORE UPDATE OF unidades_2 ON public.product_stock
  FOR EACH ROW EXECUTE FUNCTION private.check_stock_counter('second');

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

-- Replace the old signature so callers cannot select from a stale window.
DROP FUNCTION public.pick_up_stock_pieces(bigint[], uuid, boolean);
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

REVOKE ALL ON FUNCTION public.stock_manual_counts(),
  public.register_stock_piece(uuid, text, uuid, uuid),
  public.pick_up_stock_pieces(bigint[], uuid, boolean, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.stock_manual_counts(),
  public.register_stock_piece(uuid, text, uuid, uuid),
  public.pick_up_stock_pieces(bigint[], uuid, boolean, bigint)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

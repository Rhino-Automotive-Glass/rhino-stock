-- Batch scans (/escanear): a list of labels is checked without writing, then a
-- reviewed group enters, moves or leaves together, or not at all.
--   * check_stock_scans: what each label allows, and its version.
--   * apply_stock_scan_batch: the confirmed group; refused if a piece changed.
--   * scan_stock_pieces_out: refuses a label that never entered stock.
-- For both product sources. Live before the app that calls it is merged.
-- Undo: docs/platform/undo/20270102000001.sql
-- Apply by hand, this file only. Never with `supabase db push`.
-- Applied in production on 2027-01-02, at the owner's request with
-- `supabase db query --file`, before the app that calls it was merged.
BEGIN;

-- Also protect older clients that still call /pieces/out directly.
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
        WHEN piece.status = 'printed' THEN 'not_in_stock'
        WHEN piece.status = 'cancelled' THEN 'cancelled'
        WHEN piece.status IN ('sold', 'broken') THEN 'already_out'
      END AS problem
    FROM pg_catalog.unnest(v_ids) wanted
    LEFT JOIN public.stock_pieces piece ON piece.id = wanted
  ) checked;

  IF v_conflict THEN
    RETURN private.stock_scan_answer(jsonb_build_object('result', 'conflict', 'pieces', v_pieces));
  END IF;

  INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, mano_antes, actor, scan_id)
  SELECT id, p_reason, ubicacion, holder, v_actor, p_scan_id
  FROM public.stock_pieces WHERE id = ANY (v_pending) ORDER BY id;

  UPDATE public.stock_pieces SET status = p_reason, ubicacion = NULL, holder = NULL, updated_at = now()
  WHERE id = ANY (v_pending);

  RETURN private.stock_scan_answer(jsonb_build_object('result', 'saved', 'pieces', (
    SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'etiquetado', etiquetado, 'status', status, 'ubicacion', ubicacion, 'problem', NULL) ORDER BY id)
    FROM public.stock_pieces WHERE id = ANY (v_ids))));
END;
$$;

-- A scanner may learn which operation is allowed by number. Product and
-- location still require inventory access. The row version is opaque to the UI.
CREATE FUNCTION public.check_stock_scans(p_ids bigint[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_view boolean;
BEGIN
  PERFORM private.stock_actor('scan', 'inventory');
  IF coalesce(cardinality(p_ids), 0) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid list' USING ERRCODE = '22023';
  END IF;
  v_view := private.stock_can_view();
  RETURN (
    SELECT jsonb_agg(jsonb_build_object(
      'id', w.id,
      'result', CASE WHEN p.status = 'printed' THEN 'new'
                     WHEN p.status IN ('in_rack','in_hand') THEN 'stock'
                     WHEN p.status = 'cancelled' THEN 'cancelled'
                     WHEN p.id IS NULL THEN 'unknown' ELSE 'already_out' END,
      'version', md5(jsonb_build_array(p.id, p.xmin::text, p.status, p.ubicacion, p.holder, p.product_code_id)::text),
      'etiquetado', CASE WHEN v_view THEN p.etiquetado END,
      'ubicacion', CASE WHEN v_view THEN p.ubicacion END,
      'holder', CASE WHEN v_view THEN p.holder END
    ) ORDER BY w.n)
    FROM unnest(p_ids) WITH ORDINALITY w(id,n)
    LEFT JOIN public.stock_pieces p ON p.id = w.id
  );
END;
$$;

CREATE INDEX stock_batch_scan_idx ON public.stock_piece_events (scan_id)
  WHERE action IN ('scanned_in','moved','put_down','sold','broken');

-- p_versions maps label numbers to the versions reviewed on screen.
-- A changed piece stops the whole selected group. Existing movement triggers
-- snapshot both places and the actor exactly as for a single-piece operation.
CREATE FUNCTION public.apply_stock_scan_batch(p_versions jsonb, p_action text, p_scan_id uuid, p_destination jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('scan', 'inventory');
  v_ids bigint[];
  v_place boolean := p_action IN ('in','move');
  v_rack text := p_destination ->> 'name';
  v_previous bigint[];
  v_matches boolean;
  v_changed bigint[];
BEGIN
  IF p_scan_id IS NULL OR p_action IS NULL OR p_action NOT IN ('in','move','sold','broken')
     OR jsonb_typeof(p_versions) IS DISTINCT FROM 'object'
     OR v_place <> (p_destination IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid operation' USING ERRCODE = '22023';
  END IF;
  v_ids := ARRAY(SELECT k::bigint FROM jsonb_object_keys(p_versions) k ORDER BY k::bigint);
  IF cardinality(v_ids) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid list' USING ERRCODE = '22023';
  END IF;

  -- The response can be lost after commit. Recognize an exact replay even
  -- after another operator has moved the pieces again or renamed the rack.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_scan_id::text, 0));
  SELECT array_agg(piece_id ORDER BY piece_id),
         bool_and(actor = v_actor AND CASE p_action
           WHEN 'in' THEN action = 'scanned_in'
           WHEN 'move' THEN action IN ('moved','put_down')
           ELSE action = p_action END
           AND (NOT v_place OR (ubicacion = v_rack AND rack_id::text = (p_destination ->> 'id'))))
  INTO v_previous, v_matches
  FROM public.stock_piece_events
  WHERE scan_id = p_scan_id AND action IN ('scanned_in','moved','put_down','sold','broken');
  IF v_previous IS NOT NULL THEN
    IF v_previous <> v_ids OR v_matches IS NOT TRUE THEN
      RAISE EXCEPTION 'Different request' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('result','saved');
  END IF;

  IF v_place THEN
    PERFORM 1 FROM public.stock_racks r JOIN public.stock_areas a ON a.id = r.area_id
      WHERE r.id = (p_destination ->> 'id')::bigint AND r.name = v_rack
        AND a.id = (p_destination ->> 'areaId')::bigint AND a.name = (p_destination ->> 'area')
      FOR SHARE OF r, a;
    IF NOT FOUND THEN RETURN jsonb_build_object('result','unknown_rack'); END IF;
  END IF;

  PERFORM 1 FROM public.stock_pieces WHERE id = ANY(v_ids) ORDER BY id FOR UPDATE;
  SELECT array_agg(w.id) INTO v_changed
  FROM unnest(v_ids) w(id) LEFT JOIN public.stock_pieces p ON p.id = w.id
  WHERE p.id IS NULL OR (p_versions ->> w.id::text) IS DISTINCT FROM md5(jsonb_build_array(p.id, p.xmin::text, p.status, p.ubicacion, p.holder, p.product_code_id)::text)
     OR CASE WHEN p_action = 'in' THEN p.status <> 'printed'
             ELSE p.status NOT IN ('in_rack','in_hand') END;
  IF v_changed IS NOT NULL THEN
    RETURN private.stock_scan_answer(jsonb_build_object('result','changed','pieces',
      (SELECT jsonb_agg(jsonb_build_object('id', i)) FROM unnest(v_changed) i)));
  END IF;
  IF p_action = 'move' THEN
    SELECT array_agg(id) INTO v_changed FROM public.stock_pieces WHERE id = ANY(v_ids) AND ubicacion = v_rack;
    IF v_changed IS NOT NULL THEN
      RETURN private.stock_scan_answer(jsonb_build_object('result','same_rack','pieces',
      (SELECT jsonb_agg(jsonb_build_object('id', i)) FROM unnest(v_changed) i)));
    END IF;
  END IF;

  IF NOT v_place THEN
    IF (public.scan_stock_pieces_out(v_ids, p_action, p_scan_id) ->> 'result') <> 'saved' THEN
      RAISE EXCEPTION 'Unexpected exit conflict' USING ERRCODE = '55000';
    END IF;
  ELSE
    INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, rack_antes, mano_antes, actor, scan_id)
    SELECT id, CASE status WHEN 'printed' THEN 'scanned_in' WHEN 'in_hand' THEN 'put_down' ELSE 'moved' END,
           v_rack, ubicacion, holder, v_actor, p_scan_id
    FROM public.stock_pieces WHERE id = ANY(v_ids) ORDER BY id;
    UPDATE public.stock_pieces SET status = 'in_rack', ubicacion = v_rack, holder = NULL, updated_at = now()
      WHERE id = ANY(v_ids);
  END IF;
  RETURN jsonb_build_object('result','saved');
END;
$$;

REVOKE ALL ON FUNCTION public.check_stock_scans(bigint[]), public.apply_stock_scan_batch(jsonb,text,uuid,jsonb)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.check_stock_scans(bigint[]), public.apply_stock_scan_batch(jsonb,text,uuid,jsonb)
  TO authenticated;

COMMIT;

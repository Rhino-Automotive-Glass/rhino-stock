-- Moving pieces through a person's hand (asked for on 2026-12-17).
--
-- Applied by hand in the Supabase SQL editor, after 20261216000001_correct_stock_labels.sql.
-- Applied in production on 2026-12-17, at the owner's request with
-- `supabase db query --file` (the same SQL, not db push).
-- Never with `supabase db push`.
--
-- A piece leaves a rack into the hand of whoever picks it up (status in_hand,
-- holder = their email), and stays there until they put it down in a rack, or
-- somebody else scans it and takes it into their own hand. That is also how
-- pieces travel between warehouses. Whoever scans (stock.scan.inventory:
-- super_admin, admin, editor) may do it. Every step is in the piece's history,
-- with where it came from.

BEGIN;

-- Pieces ----------------------------------------------------------------------

ALTER TABLE public.stock_pieces DROP CONSTRAINT stock_pieces_status_check;
ALTER TABLE public.stock_pieces ADD CONSTRAINT stock_pieces_status_check
  CHECK (status IN ('printed', 'in_rack', 'in_hand', 'sold', 'broken', 'cancelled'));

-- The email of the person holding it, only while it is in a hand.
ALTER TABLE public.stock_pieces ADD COLUMN holder text;
ALTER TABLE public.stock_pieces ADD CONSTRAINT stock_pieces_holder_iff_in_hand
  CHECK ((status = 'in_hand') = (holder IS NOT NULL));
CREATE INDEX stock_pieces_holder_idx ON public.stock_pieces (holder) WHERE holder IS NOT NULL;

-- History -----------------------------------------------------------------------

ALTER TABLE public.stock_piece_events DROP CONSTRAINT stock_piece_events_action_check;
ALTER TABLE public.stock_piece_events ADD CONSTRAINT stock_piece_events_action_check CHECK (action IN
  ('printed', 'reprinted', 'scanned_in', 'moved', 'sold', 'broken', 'returned', 'cancelled', 'corrected',
   'picked_up', 'taken', 'put_down'));

-- Where it came from, when the action does not say it already:
--   rack_antes   the rack it left: picked_up, moved
--   mano_antes   whose hand it left: taken, put_down, and sold or broken from a hand
--   sin_escaneo  picked up from the rack window on a screen, not scanned
ALTER TABLE public.stock_piece_events
  ADD COLUMN rack_antes text,
  ADD COLUMN mano_antes text,
  ADD COLUMN sin_escaneo boolean NOT NULL DEFAULT false;

-- Movimientos reads the history by date.
CREATE INDEX stock_piece_events_created_idx ON public.stock_piece_events (created_at);

-- Counts: pieces in a hand are still stock, counted with no rack and their holder.
CREATE OR REPLACE VIEW public.stock_piece_counts WITH (security_invoker = true) AS
SELECT etiquetado, ubicacion, count(*)::integer AS piezas, holder
FROM public.stock_pieces
WHERE status IN ('in_rack', 'in_hand')
GROUP BY etiquetado, ubicacion, holder;

-- Picking up --------------------------------------------------------------------

-- Takes pieces into the caller's hand, each on its own:
--   picked_up      it was in a rack
--   taken          it was in somebody else's hand (only when scanned)
--   in_your_hand   already in the caller's hand; nothing written
--   held_by_other  in somebody else's hand, and picked on a screen: not taken
--   not_in_stock   printed, never in a rack
--   already_out    sold or broken
--   cancelled, unknown
-- `rack` and `mano` say where the piece was when this request found it.
-- p_scanned is false for the rack window.
CREATE FUNCTION public.pick_up_stock_pieces(p_piece_ids bigint[], p_scan_id uuid, p_scanned boolean DEFAULT true)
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

-- Putting down ------------------------------------------------------------------

-- Puts pieces from the caller's hand into a rack of the list. With no rack,
-- each goes back to the rack it was last picked up from. The whole request is
-- refused with 'unknown_rack' when the rack is not in the list. Each piece:
--   put_down          saved (also when this same request is sent again)
--   not_in_your_hand  not in the caller's hand (any more)
--   no_rack           going back, but the rack it came from is not in the list
--   unknown
CREATE FUNCTION public.put_down_stock_pieces(p_piece_ids bigint[], p_rack text, p_scan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('scan', 'inventory');
  v_rack constant text := upper(btrim(regexp_replace(p_rack, '\s+', ' ', 'g')));
  v_ids constant bigint[] := ARRAY(
    SELECT DISTINCT wanted FROM pg_catalog.unnest(p_piece_ids) wanted WHERE wanted IS NOT NULL ORDER BY wanted);
  v_id bigint;
  v_piece public.stock_pieces;
  v_to text;
  v_result text;
  v_answers jsonb := '[]'::jsonb;
BEGIN
  IF p_scan_id IS NULL THEN
    RAISE EXCEPTION 'A scan id is required' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Between 1 and 200 pieces per list' USING ERRCODE = '22023';
  END IF;
  IF p_rack IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.stock_racks WHERE name = v_rack) THEN
    RETURN jsonb_build_object('result', 'unknown_rack', 'pieces', '[]'::jsonb);
  END IF;

  PERFORM 1 FROM public.stock_pieces WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;

  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO v_piece FROM public.stock_pieces WHERE id = v_id;
    v_to := NULL;

    IF NOT FOUND THEN
      v_result := 'unknown';
    ELSE
      SELECT ubicacion INTO v_to FROM public.stock_piece_events
      WHERE piece_id = v_id AND scan_id = p_scan_id AND action = 'put_down';

      IF FOUND THEN
        v_result := 'put_down';
      ELSIF v_piece.status <> 'in_hand' OR v_piece.holder <> v_actor THEN
        v_result := 'not_in_your_hand';
      ELSE
        v_to := coalesce(v_rack, (
          SELECT rack_antes FROM public.stock_piece_events
          WHERE piece_id = v_id AND action = 'picked_up'
          ORDER BY id DESC LIMIT 1));

        IF v_to IS NULL OR NOT EXISTS (SELECT 1 FROM public.stock_racks WHERE name = v_to) THEN
          v_result := 'no_rack';
          v_to := NULL;
        ELSE
          INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, mano_antes, actor, scan_id)
          VALUES (v_id, 'put_down', v_to, v_piece.holder, v_actor, p_scan_id);
          UPDATE public.stock_pieces SET status = 'in_rack', ubicacion = v_to, holder = NULL, updated_at = now()
          WHERE id = v_id;
          v_result := 'put_down';
        END IF;
      END IF;
    END IF;

    v_answers := v_answers || jsonb_build_object(
      'id', v_id, 'etiquetado', v_piece.etiquetado, 'result', v_result, 'ubicacion', v_to);
  END LOOP;

  RETURN jsonb_build_object('result', 'saved', 'pieces', v_answers);
END;
$$;

-- Entrada ---------------------------------------------------------------------------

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

-- Correcting a label ------------------------------------------------------------------

-- As in 20261216000001_correct_stock_labels.sql, plus: also while in a hand.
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

REVOKE ALL ON FUNCTION
  public.pick_up_stock_pieces(bigint[], uuid, boolean),
  public.put_down_stock_pieces(bigint[], text, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION
  public.pick_up_stock_pieces(bigint[], uuid, boolean),
  public.put_down_stock_pieces(bigint[], text, uuid)
  TO authenticated;

COMMIT;

-- Check (read-only):
-- SELECT pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conname IN ('stock_pieces_status_check', 'stock_pieces_holder_iff_in_hand', 'stock_piece_events_action_check');
-- SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--   WHERE table_schema = 'public' AND (table_name, column_name) IN
--   (('stock_pieces', 'holder'), ('stock_piece_events', 'rack_antes'), ('stock_piece_events', 'mano_antes'),
--    ('stock_piece_events', 'sin_escaneo'));
-- SELECT p.oid::regprocedure, p.prosecdef, p.proconfig, p.proacl FROM pg_proc p
--   WHERE p.proname IN ('pick_up_stock_pieces', 'put_down_stock_pieces', 'scan_stock_piece_in',
--                       'scan_stock_pieces_out', 'correct_stock_piece_product');
-- SELECT pg_get_viewdef('public.stock_piece_counts'::regclass);
--
-- Undo (only while no piece is in a hand and nothing was picked up):
-- BEGIN;
-- DROP FUNCTION public.pick_up_stock_pieces(bigint[], uuid, boolean);
-- DROP FUNCTION public.put_down_stock_pieces(bigint[], text, uuid);
-- then run scan_stock_piece_in from 20261216000001_correct_stock_labels.sql, and scan_stock_pieces_out
-- from 20261212000003_stock_pieces.sql, and correct_stock_piece_product from 20261216000001, with
-- CREATE OR REPLACE;
-- DROP VIEW public.stock_piece_counts; then CREATE it as in 20261212000003_stock_pieces.sql with its grants;
-- DROP INDEX public.stock_piece_events_created_idx;
-- ALTER TABLE public.stock_piece_events DROP COLUMN rack_antes, DROP COLUMN mano_antes, DROP COLUMN sin_escaneo;
-- ALTER TABLE public.stock_piece_events DROP CONSTRAINT stock_piece_events_action_check;
-- ALTER TABLE public.stock_piece_events ADD CONSTRAINT stock_piece_events_action_check CHECK (action IN
--   ('printed', 'reprinted', 'scanned_in', 'moved', 'sold', 'broken', 'returned', 'cancelled', 'corrected'));
-- ALTER TABLE public.stock_pieces DROP CONSTRAINT stock_pieces_holder_iff_in_hand;
-- ALTER TABLE public.stock_pieces DROP COLUMN holder;
-- ALTER TABLE public.stock_pieces DROP CONSTRAINT stock_pieces_status_check;
-- ALTER TABLE public.stock_pieces ADD CONSTRAINT stock_pieces_status_check
--   CHECK (status IN ('printed', 'in_rack', 'sold', 'broken', 'cancelled'));
-- COMMIT;

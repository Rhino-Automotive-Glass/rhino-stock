-- Preserve rack history, replay complete put-downs, and support versioned manual
-- edits and complete hand lists. Apply by hand before the matching app release,
-- after 20261219000001_stock_integrity.sql.
-- Applied in production on 2026-12-19, at the owner's request with
-- `supabase db query --file` (the same SQL, not db push).
-- Never with `supabase db push`.
BEGIN;

-- Already visible through stock_manual_counts. Needed for conditional UPDATE.
GRANT SELECT (updated_at) ON public.product_stock TO authenticated;

-- Names are already on the event. Never infer old IDs or areas from a name
-- that might have been reused. Historical IDs must survive rack deletion.
ALTER TABLE public.stock_piece_events
  ADD COLUMN rack_antes_id bigint,
  ADD COLUMN area_antes text,
  ADD COLUMN rack_id bigint,
  ADD COLUMN area text;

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
REVOKE ALL ON FUNCTION private.snapshot_stock_places() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER snapshot_stock_places BEFORE INSERT ON public.stock_piece_events
  FOR EACH ROW EXECUTE FUNCTION private.snapshot_stock_places();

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
CREATE INDEX stock_hand_event_idx ON public.stock_piece_events (piece_id, id DESC)
  WHERE action IN ('picked_up', 'taken');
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
REVOKE ALL ON public.stock_hand_pieces, public.stock_hands, public.stock_movement_places, public.stock_movement_people
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stock_hand_pieces, public.stock_hands, public.stock_movement_places, public.stock_movement_people
  TO authenticated;

-- Per-piece history alone cannot replay skipped pieces or detect changed lists.
CREATE TABLE private.stock_put_down_requests (
  scan_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  piece_ids bigint[] NOT NULL,
  rack text,
  answer jsonb NOT NULL
);
ALTER TABLE private.stock_put_down_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.stock_put_down_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX stock_put_down_scan_idx ON public.stock_piece_events (scan_id) WHERE action = 'put_down';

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
REVOKE ALL ON FUNCTION public.put_down_stock_pieces(bigint[], text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.put_down_stock_pieces(bigint[], text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Seeing the inventory needs stock.view.inventory (Phase 4A).
-- Surfaces and permissions: docs/platform/security-model.md, "Seeing the inventory".
--
-- Before this, the read policies asked only for a role (hierarchy level 10 or
-- more). Access resolves an individual denial of stock.view.inventory, and
-- Stock did not ask: a person with a role and that denial still read this
-- customer's pieces, history, manual counts and rack list, and the functions
-- that scan and print told them about any piece whose number they sent.
--
-- What changes:
--   * Reading pieces, their history, the manual counts and everything
--     computed from them (the views run with the reader's rights) needs a role
--     AND stock.view.inventory, as Access resolves it: role grants and
--     individual grants, less individual denials. A denial wins, for every
--     role and next to any other permission.
--   * The list of areas and racks needs the same, or stock.scan.inventory
--     (whoever scans chooses a rack, also without a role, as before). Whoever
--     manages racks keeps reading it through the rack policies, not changed.
--   * An action keeps needing only its own permission, and does the same. What
--     it answers to a person who may not see the inventory is what the action
--     needs and nothing else: the number, the result, and for a label being
--     printed what the sticker says (its product, and its date on the print
--     page). Never a place, a person, a state or the history.
--   * Two narrow reads, for the two actions that continue on another screen:
--     public.stock_own_hand(), the numbers of the pieces in the caller's own
--     hand (to put them down), and public.stock_labels_to_print(), the labels
--     that the caller printed or reprinted. Neither gives anything to a person
--     without a role.
--   * Changing, confirming or deleting a manual count is done on a row that the
--     person saw (its exact updated_at), so in practice it needs the row to be
--     visible: PostgreSQL applies the read policy to an UPDATE or DELETE with a
--     condition. Their own policies do not change. Adding a count does not.
--
-- It only narrows: nobody reads a row or a column that they did not read
-- before, and no grant or permission changes. A person with a role and without
-- a denial sees no difference, because every role has stock.view.inventory
-- unless an administrator took it away. Check that before applying it to a
-- database in use: docs/deployment/activation-readiness.md, "Who will stop seeing
-- the inventory".
--
-- Only common Stock objects: the same file for the Rhino database and for a
-- module installation, with either product source.
--
-- Apply by hand in the Supabase SQL editor (Rhino), after 20261228000001 and
-- before the app version that needs it is merged, or with
-- scripts/stock-db.sh install (module installations). Never with
-- `supabase db push`.
-- Whether Rhino production has it: docs/platform/production-compatibility.md.
-- Not here: this file does not change once any database applied it.
--
-- Undo in the Rhino database, only together with going back to the previous app
-- version: docs/platform/undo/20261228000002.sql, whole
-- (tests/standalone/pathb-undo.sh runs that same file). It opens the inventory
-- again to people with an individual denial. A module installation is never
-- undone by hand (its ledgers record this file): ship a newer migration.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.discard_stock_product_preview(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261228000001_stock_product_preview_discard.sql first';
  END IF;
  -- Without the permission in Access, nobody could be given it: everyone would
  -- stop seeing the inventory.
  IF (SELECT count(*) FROM public.permissions
      WHERE app = 'stock' AND action = 'view' AND resource = 'inventory') <> 1 THEN
    RAISE EXCEPTION 'Access has no single permission stock.view.inventory: register it first';
  END IF;
END;
$$;

-- Who may see the inventory ---------------------------------------------------------

-- For the functions below, which run as the owner and so skip the policies. The
-- policies write the same rule out: signed-in people cannot call a private
-- function.
CREATE FUNCTION private.stock_can_view() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT coalesce(auth.uid() IS NOT NULL
    AND public.current_user_hierarchy_level() >= 10
    AND public.user_has_permission('stock', 'view', 'inventory'), false);
$$;

DROP POLICY "Users with a role can view stock" ON public.product_stock;
CREATE POLICY "Stock view permission can read stock"
  ON public.product_stock FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10
    AND (SELECT public.user_has_permission('stock', 'view', 'inventory')));

DROP POLICY "Users with a role can view pieces" ON public.stock_pieces;
CREATE POLICY "Stock view permission can read pieces"
  ON public.stock_pieces FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10
    AND (SELECT public.user_has_permission('stock', 'view', 'inventory')));

DROP POLICY "Users with a role can view piece history" ON public.stock_piece_events;
CREATE POLICY "Stock view permission can read piece history"
  ON public.stock_piece_events FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10
    AND (SELECT public.user_has_permission('stock', 'view', 'inventory')));

-- Scanning needs the list, also for a person who has the permission but no role.
DROP POLICY "Users with a role or who scan can view areas" ON public.stock_areas;
CREATE POLICY "Stock view or scan permission can read areas"
  ON public.stock_areas FOR SELECT TO authenticated
  USING (((SELECT public.current_user_hierarchy_level()) >= 10
      AND (SELECT public.user_has_permission('stock', 'view', 'inventory')))
    OR (SELECT public.user_has_permission('stock', 'scan', 'inventory')));

DROP POLICY "Users with a role or who scan can view racks" ON public.stock_racks;
CREATE POLICY "Stock view or scan permission can read racks"
  ON public.stock_racks FOR SELECT TO authenticated
  USING (((SELECT public.current_user_hierarchy_level()) >= 10
      AND (SELECT public.user_has_permission('stock', 'view', 'inventory')))
    OR (SELECT public.user_has_permission('stock', 'scan', 'inventory')));

-- The manual counts, still blind: seeing the row is one permission, seeing the
-- other person's number another one (stock.approve.inventory).
CREATE OR REPLACE FUNCTION public.stock_manual_counts()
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
  WHERE auth.uid() IS NOT NULL AND private.stock_can_view();
$$;

-- What an action answers -------------------------------------------------------------

-- The answer of a scan or a correction, as it is for who may see the inventory.
-- For anybody else the same keys, all null except the number of each piece, the
-- result, and why a piece was refused. A key added later is null too, until
-- somebody adds it here.
CREATE FUNCTION private.stock_scan_answer(p_answer jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
BEGIN
  IF private.stock_can_view() THEN
    RETURN p_answer;
  END IF;
  RETURN (
    SELECT jsonb_object_agg(answer.key, CASE
      WHEN answer.key = 'result' THEN answer.value
      WHEN answer.key = 'pieces' THEN (
        SELECT coalesce(jsonb_agg((
          SELECT jsonb_object_agg(field.key,
            CASE WHEN field.key IN ('id', 'result', 'problem') THEN field.value ELSE 'null'::jsonb END)
          FROM pg_catalog.jsonb_each(piece.value) field
        ) ORDER BY piece.ordinality), '[]'::jsonb)
        FROM pg_catalog.jsonb_array_elements(answer.value) WITH ORDINALITY piece)
      ELSE 'null'::jsonb
    END)
    FROM pg_catalog.jsonb_each(p_answer) answer);
END;
$$;

-- The label that a function answers with. For who may not see the inventory
-- only its number and, when it is about to be printed (p_print), the product
-- that the sticker says.
CREATE FUNCTION private.stock_label_answer(p_piece public.stock_pieces, p_print boolean) RETURNS public.stock_pieces
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
DECLARE
  v_label public.stock_pieces;
BEGIN
  IF private.stock_can_view() THEN
    RETURN p_piece;
  END IF;
  v_label.id := p_piece.id;
  IF p_print THEN
    v_label.etiquetado := p_piece.etiquetado;
  END IF;
  RETURN v_label;
END;
$$;

-- The functions below are the ones in use, with the same arguments, checks,
-- locks and writes. Only what they return goes through the two above.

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

  RETURN private.stock_scan_answer(jsonb_build_object('result', v_result, 'piece', to_jsonb(v_piece), 'last', v_last));
END;
$$;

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

CREATE OR REPLACE FUNCTION public.pick_up_stock_pieces(p_piece_ids bigint[], p_scan_id uuid, p_scanned boolean DEFAULT true,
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

  RETURN private.stock_scan_answer(jsonb_build_object('pieces', v_answers));
END;
$$;

-- The stored answer is whole, and what is given back depends on who asks and
-- when: the same request sent again after the permission changed.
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
    RETURN private.stock_scan_answer(v_prior.answer);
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
  RETURN private.stock_scan_answer(v_response);
END;
$$;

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
    RETURN private.stock_scan_answer(jsonb_build_object('result', 'corrected', 'piece', to_jsonb(v_piece)));
  END IF;

  IF v_piece.status NOT IN ('printed', 'in_rack', 'in_hand') THEN
    RETURN private.stock_scan_answer(jsonb_build_object('result', 'not_correctable', 'piece', to_jsonb(v_piece)));
  END IF;

  -- Only an active product, through the product interface.
  SELECT nullif(pg_catalog.btrim(p.sku), '') INTO v_code
  FROM private.stock_product(p_product_code_id) p
  WHERE p.active;

  IF v_code IS NULL THEN
    RAISE EXCEPTION 'Product not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_piece.product_code_id = p_product_code_id AND v_piece.etiquetado = v_code THEN
    RETURN private.stock_scan_answer(jsonb_build_object('result', 'unchanged', 'piece', to_jsonb(v_piece)));
  END IF;

  INSERT INTO public.stock_piece_events (piece_id, action, ubicacion, actor, scan_id, etiquetado_antes, etiquetado)
  VALUES (p_piece_id, 'corrected', v_piece.ubicacion, v_actor, p_scan_id, v_piece.etiquetado, v_code);

  UPDATE public.stock_pieces
  SET product_code_id = p_product_code_id, etiquetado = v_code, updated_at = now()
  WHERE id = p_piece_id
  RETURNING * INTO v_piece;

  RETURN private.stock_scan_answer(jsonb_build_object('result', 'corrected', 'piece', to_jsonb(v_piece)));
END;
$$;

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

  RETURN QUERY SELECT answer.* FROM public.stock_pieces piece
    CROSS JOIN LATERAL private.stock_label_answer(piece, true) answer
    WHERE piece.batch_id = p_batch_id ORDER BY piece.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_stock_piece(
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
    RETURN private.stock_label_answer(v_piece, true);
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
  RETURN private.stock_label_answer(v_piece, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.reprint_stock_label(p_piece_id bigint, p_scan_id uuid)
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

  RETURN private.stock_label_answer(v_piece, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_stock_label(p_piece_id bigint, p_scan_id uuid)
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

  RETURN private.stock_label_answer(v_piece, false);
END;
$$;

-- The two narrow reads ---------------------------------------------------------------

-- The numbers of the pieces in the caller's own hand, so that whoever scans can
-- put them down. No product, and not where they came from.
CREATE FUNCTION public.stock_own_hand() RETURNS TABLE (id bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('scan', 'inventory');
BEGIN
  IF coalesce(public.current_user_hierarchy_level(), 0) < 10 THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT piece.id FROM public.stock_pieces piece WHERE piece.holder = v_actor ORDER BY piece.id;
END;
$$;

-- The labels of one print order or one piece, for the print page: only the ones
-- that the caller printed or reprinted. What the sticker says, and the order
-- that the page marks as printed.
CREATE FUNCTION public.stock_labels_to_print(p_batch_id uuid DEFAULT NULL, p_piece_id bigint DEFAULT NULL)
RETURNS TABLE (id bigint, etiquetado text, created_at timestamptz, batch_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor constant text := private.stock_actor('print', 'labels');
BEGIN
  IF (p_batch_id IS NULL) = (p_piece_id IS NULL) THEN
    RAISE EXCEPTION 'A print order or a piece is required' USING ERRCODE = '22023';
  END IF;
  IF coalesce(public.current_user_hierarchy_level(), 0) < 10 THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT piece.id, piece.etiquetado, piece.created_at, piece.batch_id
  FROM public.stock_pieces piece
  WHERE (piece.batch_id = p_batch_id OR piece.id = p_piece_id) AND piece.status <> 'cancelled'
    AND EXISTS (
      SELECT 1 FROM public.stock_piece_events event
      WHERE event.piece_id = piece.id AND event.actor = v_actor AND event.action IN ('printed', 'reprinted'))
  ORDER BY piece.id;
END;
$$;

REVOKE ALL ON FUNCTION
  private.stock_can_view(), private.stock_scan_answer(jsonb),
  private.stock_label_answer(public.stock_pieces, boolean),
  public.stock_own_hand(), public.stock_labels_to_print(uuid, bigint)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.stock_own_hand(), public.stock_labels_to_print(uuid, bigint) TO authenticated;

COMMIT;

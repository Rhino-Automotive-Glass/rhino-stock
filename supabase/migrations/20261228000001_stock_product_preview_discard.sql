-- Cancelling an import review (Phase 3 fixes): what 20261227000001 lacked to
-- make "Cancelar" true, and to clean up without waiting for the next upload.
-- Contract for the app: docs/platform/phase-3-fixes-handoff.md.
--
-- Before this, a review that somebody cancelled on the screen could still be
-- confirmed for 30 minutes by whoever kept its id and digest, and an expired
-- one stayed stored until somebody reviewed another file.
--
-- Everywhere: public.discard_stock_product_preview, for signed-in people.
-- Where products belong to Rhino Code (the Rhino database, or a module
-- installation with the rhino source) it answers "unsupported" and refuses
-- everyone, like the rest of product administration; nothing else is added.
--
-- Only in a standalone installation: the private function that discards, the
-- one that cleans up (owner only; supabase/module/maintenance/ schedules it)
-- and an index to find what a preview became.
--
-- Rules:
--   * A person discards only their own previews. Another person's, an unknown
--     one and one already cleaned up get the same refusal, and nothing
--     changes.
--   * Discarding and confirming the same preview wait for each other on its
--     row. Discarded first: the confirmation gets "preview_unavailable", as
--     if it had expired. Confirmed first: discarding undoes nothing, and
--     answers "confirmed" with what the import did.
--   * Discarding erases the rows at once and leaves an expired, empty record
--     until the next cleanup, so that asking again (a double click, a lost
--     answer) gets the same answer.
--   * It takes no lock on public.stock_products: it waits only for a
--     confirmation of the same preview, and nothing waits for it.
--
-- Apply by hand in the Supabase SQL editor (Rhino), after 20261227000001, or
-- with scripts/stock-db.sh install (module installations). Never with
-- `supabase db push`.
-- Applied in Rhino production on 2026-12-28, right after 20261227000001, at the
-- owner's request with `supabase db query --file`; production's Stock catalog
-- matched the replay before (235 facts) and after (237).
--
-- Undo in the Rhino database (tests/standalone/pathb-undo.sh runs it):
--   DROP FUNCTION public.discard_stock_product_preview(uuid);
-- A module installation is never undone by hand (its ledgers record this
-- file): ship a newer migration.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('private.stock_check_product_admin()') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261227000001_stock_product_admin.sql first';
  END IF;
END;
$$;

-- Every installation ---------------------------------------------------------------

CREATE FUNCTION public.discard_stock_product_preview(p_preview_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.stock_check_product_admin();
  PERFORM private.stock_actor('manage', 'products');
  RETURN private.stock_product_admin_discard(p_preview_id);
END;
$$;

REVOKE ALL ON FUNCTION public.discard_stock_product_preview(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.discard_stock_product_preview(uuid) TO authenticated;

-- Standalone installations only -----------------------------------------------------
DO $install$
DECLARE
  v_source text;
BEGIN
  IF to_regclass('private.stock_module_state') IS NOT NULL THEN
    SELECT product_source INTO v_source FROM private.stock_module_state WHERE module = 'stock';
  END IF;
  IF v_source IS DISTINCT FROM 'standalone' THEN
    RETURN;
  END IF;
  IF to_regclass('private.stock_product_previews') IS NULL OR to_regclass('private.stock_product_changes') IS NULL
     OR to_regclass('private.stock_product_requests') IS NULL THEN
    RAISE EXCEPTION 'This installation is recorded as standalone, but the tables of 20261227000001 do not exist';
  END IF;

  EXECUTE $standalone$

-- From a preview to what it became.
CREATE INDEX stock_product_changes_preview_idx ON private.stock_product_changes (preview_id) WHERE preview_id IS NOT NULL;

-- discarded  nobody can confirm it any more, and nothing was imported from it
-- confirmed  it was already imported: the request that did it and its answer
CREATE FUNCTION private.stock_product_admin_discard(p_preview_id uuid) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_actor constant uuid := auth.uid();
  v_is_kept boolean;
  v_request private.stock_product_requests;
BEGIN
  IF p_preview_id IS NULL THEN
    RAISE EXCEPTION 'Which preview to discard is missing' USING ERRCODE = '22023', DETAIL = '{"code": "invalid_request"}';
  END IF;

  -- A confirmation holds this row until it ends, and then has deleted it or left it as it was.
  PERFORM FROM private.stock_product_previews p WHERE p.id = p_preview_id AND p.actor_id = v_actor FOR UPDATE;
  v_is_kept := FOUND;
  PERFORM private.stock_actor('manage', 'products');

  IF v_is_kept THEN
    -- Expired since it was made, whatever the clock says: no confirmation accepts it.
    UPDATE private.stock_product_previews p SET rows = '[]'::jsonb, expires_at = p.created_at WHERE p.id = p_preview_id;
    RETURN pg_catalog.jsonb_build_object('result', 'discarded');
  END IF;

  SELECT r.* INTO v_request FROM private.stock_product_requests r
  WHERE r.actor_id = v_actor AND r.operation = 'import'
    AND r.request_id = (SELECT c.request_id FROM private.stock_product_changes c
                        WHERE c.preview_id = p_preview_id AND c.actor_id = v_actor LIMIT 1);
  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object('result', 'confirmed', 'request_id', v_request.request_id, 'answer', v_request.answer);
  END IF;
  RAISE EXCEPTION 'The preview expired, was used or does not exist'
    USING ERRCODE = '55000', DETAIL = '{"code": "preview_unavailable"}';
END;
$$;

-- Deletes previews that nobody can confirm any more, oldest first, at most
-- p_limit in one call; returns how many. For the owner, on a schedule: it
-- skips rows in use, and touches no live preview, no answered request and no
-- record of changes.
CREATE FUNCTION private.stock_purge_product_previews(p_limit integer DEFAULT 500) RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'A cleanup deletes 1 to 10000 previews' USING ERRCODE = '22023';
  END IF;
  DELETE FROM private.stock_product_previews WHERE id IN (
    SELECT p.id FROM private.stock_product_previews p
    WHERE p.expires_at <= pg_catalog.clock_timestamp()
    ORDER BY p.expires_at, p.id LIMIT p_limit FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION
  private.stock_product_admin_discard(uuid),
  private.stock_purge_product_previews(integer)
  FROM PUBLIC, anon, authenticated, service_role;

  $standalone$;
END;
$install$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Stock module: schedules the cleanup of import reviews that nobody can
-- confirm any more (expired or cancelled), every 10 minutes, with pg_cron.
-- An operator runs it once per standalone installation, after
-- `scripts/stock-db.sh verify`, as the database owner:
--
--   psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/module/maintenance/preview-cleanup.sql
--
-- Running it again leaves one job, not two. It enables the extension pg_cron
-- if it is not there; that is why it is not part of the installation. Without
-- pg_cron, any scheduler that can open a connection as the owner runs the same
-- statement instead:
--
--   psql "$DB_URL" -X -v ON_ERROR_STOP=1 -c 'SELECT private.stock_purge_product_previews()'
--
-- The job runs as whoever scheduled it, inside the database: no key of the
-- API, no address and no password are stored. To stop it:
--   SELECT cron.unschedule('stock-preview-cleanup');
-- What to look at and what to do when it fails:
-- docs/platform/phase-3-fixes-handoff.md, "Cleanup".
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('private.stock_purge_product_previews(integer)') IS NULL THEN
    RAISE EXCEPTION 'Nothing to schedule: this is not a standalone Stock installation with migration 20261228000001';
  END IF;
  IF NOT pg_has_role(current_user, (SELECT proowner FROM pg_catalog.pg_proc
      WHERE oid = 'private.stock_purge_product_previews(integer)'::regprocedure), 'USAGE') THEN
    RAISE EXCEPTION 'Run this as the owner of the database objects, not as %', current_user;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE EXCEPTION 'pg_cron is not available in this database: schedule the statement of this file''s header elsewhere';
  END IF;
END;
$$;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

-- By name: an existing job of this name is replaced.
SELECT cron.schedule('stock-preview-cleanup', '*/10 * * * *', 'SELECT private.stock_purge_product_previews()');

COMMIT;

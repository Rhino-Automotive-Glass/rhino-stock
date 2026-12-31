-- Stock module: is this installation ready for people to use it? For the
-- operator, before turning Stock on in the launcher or giving out its address.
-- Read-only, for any module installation, local or hosted, as the database
-- owner. After `scripts/stock-db.sh verify` (or the provisioner's own run of
-- checks/verify.sql), which this does not repeat.
--
-- It compares the database with what the operator says it should be, taken from
-- the installation's own record and its app's settings, never from the database:
--
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 \
--     -v source=standalone \
--     -v origin=https://stock.customer.example \
--     -v migration=20261228000002 \
--     -f supabase/module/checks/activation.sql
--
--   source     the product source this customer was sold: standalone or rhino
--   origin     NEXT_PUBLIC_STOCK_URL of the app that will use this database
--   migration  the last file in supabase/migrations of the app's release
--   cleanup    optional: "elsewhere" when another scheduler than pg_cron runs
--              the clean-up of import reviews. Nothing here can see its runs:
--              the operator keeps that scheduler's own evidence. Only an
--              operator says it; this check never assumes it
--
-- With standalone products, the clean-up must have worked before anybody is let
-- in: the one job of maintenance/preview-cleanup.sql, whose last finished run
-- succeeded in the last 20 minutes. Just after scheduling it the answer is STOP:
-- wait for its first run, at most 10 minutes, and check again. This file never
-- schedules, repairs, runs or turns on anything.
--
-- One line for each check: ok, note (nothing to repair, but know it), or stop.
-- Any stop ends in an error. What each one means and how to recover:
-- docs/deployment/activation-readiness.md.
\if :{?cleanup}
\else
  \set cleanup pg_cron
\endif
BEGIN READ ONLY;
\o /dev/null
SELECT set_config('stock.activation.source', :'source', true),
       set_config('stock.activation.origin', :'origin', true),
       set_config('stock.activation.migration', :'migration', true),
       set_config('stock.activation.cleanup', :'cleanup', true);
\o

DO $$
DECLARE
  want_source constant text := current_setting('stock.activation.source');
  want_origin constant text := current_setting('stock.activation.origin');
  want_migration constant text := current_setting('stock.activation.migration');
  want_cleanup constant text := current_setting('stock.activation.cleanup');
  stops text[] := '{}';
  state record;
  app record;
  jobs record;
  job record;
  run record;
  fault text;
  found text;
  behind text;
  people integer := 0;
  viewers integer := 0;
  overdue integer;
  person record;
BEGIN
  IF want_source NOT IN ('standalone', 'rhino') OR want_migration !~ '^[0-9]{14}$' OR want_cleanup NOT IN ('pg_cron', 'elsewhere')
     OR want_origin !~ '^https?://[a-z0-9.-]+(:[0-9]+)?$' THEN
    RAISE EXCEPTION 'Say what this installation should be: source (standalone or rhino), origin (https://host, nothing after it), migration (14 digits), cleanup (pg_cron or elsewhere)';
  END IF;

  -- Which database is this?
  IF to_regclass('private.stock_module_state') IS NULL THEN
    RAISE EXCEPTION 'STOP identity: %', CASE WHEN to_regclass('public.stock_pieces') IS NOT NULL
      THEN 'this database has Stock but no installation record: it looks like the Rhino database, which is not activated this way'
      ELSE 'Stock is not installed in this database' END;
  END IF;
  SELECT product_source, installed_at INTO state FROM private.stock_module_state WHERE module = 'stock';
  SELECT url, is_active INTO app FROM public.connected_apps WHERE key = 'stock';
  RAISE NOTICE 'note identity: database % on this server, Stock installed on %; compare both with the installation''s own record',
    current_database(), to_char(state.installed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"');

  -- The origin is also what every label of this installation will hold.
  IF app.url IS NOT DISTINCT FROM want_origin THEN
    RAISE NOTICE 'ok   origin: Stock is registered at %', app.url;
  ELSE
    stops := stops || format('origin: this database registers Stock at %s, the app is %s. Either this is another customer''s database, or the address was never set', coalesce(app.url, 'no address'), want_origin);
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key) INTO found FROM public.connected_apps WHERE key <> 'stock' AND url = want_origin;
  IF found IS NOT NULL THEN
    stops := stops || format('origin: %s is registered at the same address as Stock', found);
  END IF;

  IF state.product_source IS DISTINCT FROM want_source THEN
    stops := stops || format('product source: installed with %s, expected %s. It cannot be switched: install again in an empty database', coalesce(state.product_source, 'none'), want_source);
  ELSIF to_regclass(CASE want_source WHEN 'standalone' THEN 'public.stock_products' ELSE 'public.product_codes' END) IS NULL THEN
    stops := stops || format('product source: %s is recorded, but its products are not in this database', want_source);
  ELSE
    RAISE NOTICE 'ok   product source: %', want_source;
  END IF;

  -- Everything the app of this release calls. A database that is ahead is fine
  -- for the app that is running, not for judging it with these files.
  SELECT max(version) INTO found FROM private.stock_schema_migrations WHERE kind = 'migration';
  IF NOT EXISTS (SELECT FROM private.stock_schema_migrations WHERE kind = 'migration' AND version = want_migration) THEN
    stops := stops || format('migrations: %s is not applied here (the last one is %s). Install this release before its app', want_migration, coalesce(found, 'none'));
  ELSIF found > want_migration THEN
    stops := stops || format('migrations: the database is at %s, after %s: check it with the files of its own release', found, want_migration);
  ELSE
    RAISE NOTICE 'ok   migrations: up to %', found;
  END IF;
  IF to_regclass('private.platform_migrations') IS NULL THEN
    RAISE NOTICE 'note migrations: this database has no shared ledger of Access (private.platform_migrations)';
  ELSE
    SELECT string_agg(coalesce(s.version, p.version), ', ' ORDER BY coalesce(s.version, p.version)) INTO behind
    FROM private.stock_schema_migrations s
    FULL JOIN (SELECT version, checksum FROM private.platform_migrations WHERE module = 'stock') p ON p.version = s.version
    WHERE s.sha256 IS DISTINCT FROM p.checksum;
    IF behind IS NULL THEN
      RAISE NOTICE 'ok   migrations: both ledgers say the same';
    ELSE
      stops := stops || format('migrations: the two ledgers do not say the same about %s', behind);
    END IF;
  END IF;

  -- The launcher only shows or hides the link. It never was a lock.
  RAISE NOTICE 'note launcher: Stock is % in Access''s launcher. That is only the link: who may enter and what they see are permissions',
    CASE WHEN app.is_active THEN 'shown' ELSE 'hidden' END;

  -- Asked as each person, with Access's own functions.
  FOR person IN SELECT u.id, u.email FROM auth.users u LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', person.id, 'email', person.email, 'role', 'authenticated')::text, true);
    CONTINUE WHEN public.current_user_hierarchy_level() < 10;
    people := people + 1;
    IF public.user_has_permission('stock', 'view', 'inventory') THEN viewers := viewers + 1; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', '', true);
  RAISE NOTICE 'note people: % with a role, % of them see the inventory (checks/inventory-viewers.sql lists the others)', people, viewers;

  -- Abandoned files of products, which only a standalone installation has.
  IF state.product_source = 'standalone'
     AND (to_regclass('private.stock_product_previews') IS NULL OR to_regprocedure('private.stock_purge_product_previews(integer)') IS NULL) THEN
    stops := stops || 'clean-up: what it needs is not in this database. Verify the installation (checks/verify.sql)'::text;
  ELSIF state.product_source = 'standalone' THEN
    IF want_cleanup = 'elsewhere' THEN
      RAISE NOTICE 'note clean-up: another scheduler runs it, as you said. Its runs are NOT checked here: keep its own evidence that it succeeded in this database in the last 20 minutes';
    ELSE
      -- What the job says of itself is not repeated in any answer: only what is wrong.
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname = 'pg_cron') THEN
          fault := 'pg_cron is not enabled, so nothing deletes abandoned imports. Run maintenance/preview-cleanup.sql';
        ELSIF row_security_active('cron.job') OR row_security_active('cron.job_run_details') THEN
          RAISE insufficient_privilege; -- only this role's own jobs would be seen
        ELSE
          SELECT count(*) AS total, count(*) FILTER (WHERE jobname = 'stock-preview-cleanup') AS named INTO jobs
          FROM cron.job WHERE jobname = 'stock-preview-cleanup' OR command ILIKE '%stock_purge_product_previews%';
          IF jobs.named = 0 THEN
            fault := 'the job stock-preview-cleanup is missing. Run maintenance/preview-cleanup.sql';
          ELSIF jobs.total > 1 THEN
            fault := format('%s jobs have its name or do its work, and it must be one. Remove them with cron.unschedule and run maintenance/preview-cleanup.sql', jobs.total);
          ELSE
            SELECT * INTO job FROM cron.job WHERE jobname = 'stock-preview-cleanup';
            found := concat_ws(', ',
              CASE WHEN job.schedule IS DISTINCT FROM '*/10 * * * *' THEN 'schedule' END,
              CASE WHEN job.command IS DISTINCT FROM 'SELECT private.stock_purge_product_previews()' THEN 'statement' END,
              CASE WHEN job.database IS DISTINCT FROM current_database() THEN 'database' END,
              CASE WHEN job.username IS DISTINCT FROM (SELECT pg_get_userbyid(proowner)::text FROM pg_catalog.pg_proc
                WHERE oid = to_regprocedure('private.stock_purge_product_previews(integer)')) THEN 'owner' END);
            -- Its last finished run, whatever it was: an older success says
            -- nothing after a failure, and an attempt on its way says nothing yet.
            SELECT * INTO run FROM cron.job_run_details d
            WHERE d.jobid = job.jobid AND coalesce(d.status, '') NOT IN ('starting', 'running', 'connecting', 'sending')
            ORDER BY d.runid DESC LIMIT 1;
            fault := CASE
              WHEN found <> '' THEN format('the job stock-preview-cleanup is not the one of maintenance/preview-cleanup.sql: %s. Remove it with cron.unschedule and run that file, as the owner of the database objects', found)
              WHEN job.active IS NOT TRUE THEN 'the job stock-preview-cleanup is off. Remove it with cron.unschedule and run maintenance/preview-cleanup.sql'
              WHEN run.runid IS NULL THEN 'the job has not finished a run yet. Wait for the next one, at most 10 minutes, and check again'
              WHEN (run.database, run.username, run.command) IS DISTINCT FROM (job.database, job.username, job.command)
                THEN 'the last run was not of this job as it is now. Wait for the next one, at most 10 minutes, and check again'
              WHEN run.status = 'failed' THEN 'the last run failed. Find out why in cron.job_run_details, correct it, and check again after a later run succeeds'
              WHEN run.status IS DISTINCT FROM 'succeeded' THEN 'the last run did not succeed. Look at it in cron.job_run_details, and check again after a later run succeeds'
              WHEN run.end_time IS NULL THEN 'the last run does not say when it ended. Wait for the next one, at most 10 minutes, and check again'
              WHEN run.end_time > now() THEN 'the last run ended in the future. Check again after the next one; if it says the same, look at the clock of the server'
              WHEN run.end_time < now() - interval '20 minutes' THEN 'the last run succeeded too long ago: more than 20 minutes, and it runs every 10. Find out why the scheduler stopped, and check again after a run succeeds'
            END;
          END IF;
        END IF;
      EXCEPTION WHEN insufficient_privilege OR undefined_table OR undefined_column THEN
        fault := 'pg_cron''s jobs and runs cannot be read completely. Run this check as the owner of the database objects';
      END;
      IF fault IS NULL THEN
        RAISE NOTICE 'ok   clean-up: every 10 minutes; the last run succeeded at %', to_char(run.end_time AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"');
      ELSE
        stops := stops || ('clean-up: ' || fault);
      END IF;
    END IF;
    SELECT count(*) INTO overdue FROM private.stock_product_previews WHERE expires_at < now() - interval '1 hour';
    IF overdue > 0 THEN
      stops := stops || format('clean-up: %s abandoned import(s) should be gone already. Run SELECT private.stock_purge_product_previews(10000) until it answers 0, then find out why', overdue);
    END IF;
  ELSE
    RAISE NOTICE 'ok   clean-up: nothing to schedule for this product source';
  END IF;

  IF cardinality(stops) > 0 THEN
    RAISE EXCEPTION E'Not ready:\n%', (SELECT string_agg('STOP ' || s, E'\n') FROM unnest(stops) s);
  END IF;
  RAISE NOTICE 'READY: the database is what the operator said. Next: sign in, and scan a label printed there';
END;
$$;
ROLLBACK;

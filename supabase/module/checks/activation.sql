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
--              the clean-up of import reviews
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
  job record;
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
  IF state.product_source = 'standalone' AND to_regclass('private.stock_product_previews') IS NOT NULL THEN
    IF want_cleanup = 'elsewhere' THEN
      RAISE NOTICE 'note clean-up: another scheduler runs it; check it there';
    ELSIF to_regclass('cron.job') IS NULL THEN
      stops := stops || 'clean-up: pg_cron is not enabled, so nothing deletes abandoned imports. Run maintenance/preview-cleanup.sql'::text;
    ELSE
      EXECUTE $q$
        SELECT count(*) AS jobs, bool_and(active AND schedule = '*/10 * * * *' AND database = current_database()
                 AND command = 'SELECT private.stock_purge_product_previews()') AS is_right,
               (SELECT d.status || ' at ' || to_char(d.start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"') FROM cron.job_run_details d
                 WHERE d.jobid = min(j.jobid) AND d.status NOT IN ('starting', 'running') ORDER BY d.runid DESC LIMIT 1) AS last_run,
               (SELECT d.status = 'failed' FROM cron.job_run_details d
                 WHERE d.jobid = min(j.jobid) AND d.status NOT IN ('starting', 'running') ORDER BY d.runid DESC LIMIT 1) AS has_failed
        FROM cron.job j WHERE jobname = 'stock-preview-cleanup'$q$ INTO job;
      IF job.jobs = 0 THEN
        stops := stops || 'clean-up: the job stock-preview-cleanup is missing. Run maintenance/preview-cleanup.sql'::text;
      ELSIF job.jobs > 1 OR NOT job.is_right THEN
        stops := stops || 'clean-up: the job stock-preview-cleanup is not the one of maintenance/preview-cleanup.sql, or is off. Run that file again'::text;
      ELSIF job.has_failed THEN
        stops := stops || format('clean-up: the last run failed (%s): SELECT status, return_message FROM cron.job_run_details ORDER BY runid DESC LIMIT 5', job.last_run);
      ELSE
        RAISE NOTICE 'ok   clean-up: every 10 minutes; %', coalesce('last run ' || job.last_run, 'it has not run yet: look again in 10 minutes');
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

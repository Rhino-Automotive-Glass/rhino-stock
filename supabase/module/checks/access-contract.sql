-- Stock module: Access prerequisites (the installation contract with Access).
--
-- Read-only. Raises, naming everything that is missing, when the database does
-- not provide what Stock consumes from Access (Phase 1A, baseline
-- 20261220002000 plus the module registry 20261221000000) and from Supabase.
-- On success it marks the current transaction (stock.install.contract_ok) so
-- that baseline/stock.sql can run next in the same transaction, and records
-- what it verified (stock.install.access_contract) for the installation
-- ledger. A fragment: no BEGIN/COMMIT. `scripts/stock-db.sh check` runs it in a
-- transaction that is rolled back.
-- See docs/platform/access-integration.md for the contract itself.

DO $$
DECLARE
  problems text[] := '{}';
  missing text;
  ledger_version text;
  fn record;
BEGIN
  -- Supabase Auth and API roles.
  IF to_regclass('auth.users') IS NULL THEN
    problems := problems || 'Supabase Auth: auth.users';
  END IF;
  SELECT string_agg(f, ', ') INTO missing
  FROM unnest(ARRAY['auth.uid()', 'auth.jwt()', 'auth.role()']) f
  WHERE to_regprocedure(f) IS NULL;
  IF missing IS NOT NULL THEN
    problems := problems || ('Supabase Auth helpers: ' || missing);
  END IF;
  SELECT string_agg(r, ', ') INTO missing
  FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
  WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = r);
  IF missing IS NOT NULL THEN
    problems := problems || ('Supabase API roles: ' || missing);
  END IF;
  IF to_regnamespace('private') IS NULL THEN
    problems := problems || 'Access schema: private'::text;
  END IF;

  -- Access tables and the columns Stock reads (policies, app, registration).
  SELECT string_agg(t || '.' || c, ', ') INTO missing
  FROM (VALUES
    ('public.roles', 'name'), ('public.roles', 'hierarchy_level'),
    ('public.user_roles', 'user_id'), ('public.user_roles', 'role_id'),
    ('public.permissions', 'app'), ('public.permissions', 'action'), ('public.permissions', 'resource'),
    ('public.role_permissions', 'role_id'), ('public.role_permissions', 'permission_id'),
    ('public.user_permissions', 'user_id'), ('public.user_permissions', 'permission_id'),
    ('public.user_permissions', 'granted'),
    ('public.connected_apps', 'key'), ('public.connected_apps', 'url'), ('public.connected_apps', 'is_active')
  ) AS need(t, c)
  WHERE to_regclass(t) IS NULL OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = to_regclass(t) AND a.attname = c AND a.attnum > 0 AND NOT a.attisdropped);
  IF missing IS NOT NULL THEN
    problems := problems || ('Access tables/columns: ' || missing);
  END IF;

  -- Authorization contract: exact signatures and result types.
  FOR fn IN
    SELECT * FROM (VALUES
      ('public.user_has_permission(text,text,text)', 'boolean', 'authorization'),
      ('public.current_user_hierarchy_level()', 'integer', 'authorization'),
      ('public.get_my_permissions()', 'record', 'authorization'),
      ('private.access_register_app(text,text,text,text,integer)', 'boolean', 'registration'),
      ('private.access_set_app_url(text,text)', 'void', 'registration'),
      ('private.access_set_app_active(text,boolean)', 'void', 'registration'),
      ('private.access_register_permission(text,text,text,text,text,text[])', 'boolean', 'registration'),
      ('private.access_grant_role_permissions(text,text,text,text[])', 'integer', 'registration')
    ) AS f(sig, result, kind)
  LOOP
    IF to_regprocedure(fn.sig) IS NULL THEN
      problems := problems || format('Access %s function %s%s', fn.kind, fn.sig,
        CASE WHEN fn.kind = 'registration'
          THEN ' (Access migration 20261221000000_access_module_registry.sql or later)' ELSE '' END);
    ELSIF (SELECT pg_catalog.format_type(p.prorettype, NULL) FROM pg_catalog.pg_proc p
           WHERE p.oid = to_regprocedure(fn.sig)) IS DISTINCT FROM fn.result THEN
      problems := problems || format('Access function %s must return %s', fn.sig, fn.result);
    END IF;
  END LOOP;

  -- The app calls these as the signed-in user.
  IF to_regprocedure('public.user_has_permission(text,text,text)') IS NOT NULL
     AND to_regprocedure('public.get_my_permissions()') IS NOT NULL
     AND to_regprocedure('public.current_user_hierarchy_level()') IS NOT NULL THEN
    SELECT string_agg(f, ', ') INTO missing
    FROM unnest(ARRAY['public.user_has_permission(text,text,text)', 'public.get_my_permissions()',
                      'public.current_user_hierarchy_level()']) f
    WHERE NOT has_function_privilege('authenticated', f, 'EXECUTE');
    IF missing IS NOT NULL THEN
      problems := problems || ('EXECUTE for authenticated on: ' || missing);
    END IF;
  END IF;

  -- Stock's default grants and read policies assume the six system roles,
  -- each at hierarchy level 10 or above.
  IF to_regclass('public.roles') IS NOT NULL THEN
    SELECT string_agg(r, ', ') INTO missing
    FROM unnest(ARRAY['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer']) r
    WHERE NOT EXISTS (SELECT FROM public.roles WHERE name = r AND hierarchy_level >= 10);
    IF missing IS NOT NULL THEN
      problems := problems || ('Access roles (level >= 10): ' || missing);
    END IF;
  END IF;

  -- When Access keeps a migration ledger, it must be recent enough.
  IF to_regclass('private.platform_migrations') IS NOT NULL THEN
    EXECUTE $q$SELECT max(version) FROM private.platform_migrations WHERE module = 'access'$q$
      INTO ledger_version;
    IF ledger_version IS NULL OR ledger_version < '20261221000000' THEN
      problems := problems || format('Access ledger version %s; 20261221000000 or later is required',
        coalesce(ledger_version, 'none'));
    END IF;
  END IF;

  IF cardinality(problems) > 0 THEN
    RAISE EXCEPTION 'Stock cannot be installed: Access prerequisites are missing or incompatible'
      USING ERRCODE = '55000',
        DETAIL = array_to_string(problems, E'\n'),
        HINT = 'Install Access (rhino-access, Phase 1A: baseline 20261220002000 and migration '
          '20261221000000 or later) on this database first. See docs/platform/access-integration.md.';
  END IF;

  PERFORM set_config('stock.install.contract_ok', 'on', true);
  PERFORM set_config('stock.install.access_contract', jsonb_build_object(
    'contract', 'access-authorization-v1+registry-v1',
    'requires', jsonb_build_object('baseline', '20261220002000', 'registry', '20261221000000'),
    'access_ledger_version', ledger_version,
    'verified_at', now())::text, true);
END;
$$;

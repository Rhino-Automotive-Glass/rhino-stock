-- Stock module: security invariants. Read-only; raises listing every
-- violation. Run by `scripts/stock-db.sh security` (npm run test:security) on
-- a module installation. Scope: every object in public and private (Access's
-- included), plus Stock-specific rules. The existing Rhino database is checked
-- by rhino-product-code-description's security-invariants.sql instead (its
-- legacy default grants differ; see docs/platform/security-model.md).

DO $$
DECLARE
  problems text[] := '{}';
  found text;
BEGIN
  -- 1. Row level security on every table in public (exposed through the API)
  -- and on Stock's own private tables. Other modules' private tables are only
  -- reported: the private schema is never exposed, so for them RLS is a
  -- second layer that belongs to their owner (see PHASE-1B-VERIFICATION.md).
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
    AND (n.nspname = 'public' OR (n.nspname = 'private' AND c.relname ~ '^stock_'));
  IF found IS NOT NULL THEN problems := problems || ('Tables without RLS: ' || found); END IF;
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
    AND n.nspname = 'private' AND c.relname !~ '^stock_';
  IF found IS NOT NULL THEN
    RAISE NOTICE 'Not Stock''s (reported to its owner): private tables without RLS: %', found;
  END IF;

  -- 2. Every SECURITY DEFINER function pins its search_path; Stock's pin it empty.
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.prosecdef
    AND NOT EXISTS (SELECT FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%');
  IF found IS NOT NULL THEN problems := problems || ('SECURITY DEFINER without search_path: ' || found); END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.proname ~ '(stock|rack)'
    AND NOT ('search_path=""' = ANY (coalesce(p.proconfig, '{}')));
  IF found IS NOT NULL THEN problems := problems || ('Stock functions without an empty search_path: ' || found); END IF;

  -- 3. Nothing callable without signing in, and nothing in private callable
  -- through the API at all.
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.prokind = 'f'
    AND (has_function_privilege('anon', p.oid, 'EXECUTE')
      OR EXISTS (SELECT FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                 WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'));
  IF found IS NOT NULL THEN problems := problems || ('Functions executable by anon or PUBLIC: ' || found); END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND (has_function_privilege('authenticated', p.oid, 'EXECUTE')
      OR has_function_privilege('service_role', p.oid, 'EXECUTE'));
  IF found IS NOT NULL THEN problems := problems || ('Private functions executable by API roles: ' || found); END IF;
  SELECT string_agg(r, ', ') INTO found FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
  WHERE has_schema_privilege(r, 'private', 'USAGE');
  IF found IS NOT NULL THEN problems := problems || ('Roles with USAGE on schema private: ' || found); END IF;

  -- 4. anon holds no privilege on any relation in public or private.
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'private') AND c.relkind IN ('r', 'v', 'm', 'p', 'S')
    AND (EXISTS (SELECT FROM aclexplode(c.relacl) x JOIN pg_catalog.pg_roles g ON g.oid = x.grantee
                 WHERE g.rolname = 'anon')
      OR EXISTS (SELECT FROM pg_catalog.pg_attribute a, aclexplode(a.attacl) x
                 JOIN pg_catalog.pg_roles g ON g.oid = x.grantee
                 WHERE a.attrelid = c.oid AND g.rolname = 'anon'));
  IF found IS NOT NULL THEN problems := problems || ('Relations with anon privileges: ' || found); END IF;

  -- 5. Stock relations: no service_role privileges (no legacy default grants),
  -- views run with the caller's rights.
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE ((n.nspname = 'public' AND (c.relname ~ '^stock_' OR c.relname = 'product_stock'))
      OR (n.nspname = 'private' AND c.relname ~ '^stock_'))
    AND (EXISTS (SELECT FROM aclexplode(c.relacl) x JOIN pg_catalog.pg_roles g ON g.oid = x.grantee
                 WHERE g.rolname = 'service_role')
      OR EXISTS (SELECT FROM pg_catalog.pg_attribute a, aclexplode(a.attacl) x
                 JOIN pg_catalog.pg_roles g ON g.oid = x.grantee
                 WHERE a.attrelid = c.oid AND g.rolname = 'service_role'));
  IF found IS NOT NULL THEN problems := problems || ('Stock relations with service_role privileges: ' || found); END IF;
  SELECT string_agg(c.relname, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'v' AND c.relname ~ '^stock_'
    AND NOT ('security_invoker=true' = ANY (coalesce(c.reloptions, '{}')));
  IF found IS NOT NULL THEN problems := problems || ('Stock views without security_invoker: ' || found); END IF;

  -- 6. Pieces, history, products and private tables are read-only to signed-in users.
  SELECT string_agg(t || ':' || priv, ', ') INTO found
  FROM unnest(ARRAY['public.stock_pieces', 'public.stock_piece_events', 'private.stock_put_down_requests',
                    'public.stock_products', 'private.stock_module_state', 'private.stock_schema_migrations',
                    'private.stock_product_previews', 'private.stock_product_requests', 'private.stock_product_changes']) t,
       unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) priv
  WHERE to_regclass(t) IS NOT NULL AND has_table_privilege('authenticated', t, priv);
  IF found IS NOT NULL THEN problems := problems || ('Signed-in users can write: ' || found); END IF;
  SELECT string_agg(t, ', ') INTO found
  FROM unnest(ARRAY['private.stock_put_down_requests', 'public.stock_products', 'private.stock_module_state',
                    'private.stock_schema_migrations', 'private.stock_product_previews',
                    'private.stock_product_requests', 'private.stock_product_changes']) t
  WHERE to_regclass(t) IS NOT NULL AND has_table_privilege('authenticated', t, 'SELECT');
  IF found IS NOT NULL THEN problems := problems || ('Signed-in users can read: ' || found); END IF;

  -- 7. Blind counts: the count columns are never readable on the base table.
  SELECT string_agg(col, ', ') INTO found
  FROM unnest(ARRAY['unidades', 'unidades_2', 'contado_por', 'contado_por_2', 'etiquetado', 'confirmado_por']) col
  WHERE has_column_privilege('authenticated', 'public.product_stock', col, 'SELECT');
  IF found IS NOT NULL THEN problems := problems || ('product_stock columns readable directly: ' || found); END IF;
  IF has_column_privilege('authenticated', 'public.product_stock', 'contado_por_2', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.product_stock', 'contado_por_2', 'INSERT') THEN
    problems := problems || 'contado_por_2 is writable; only the counter trigger may set it'::text;
  END IF;

  -- 8. Every public Stock SECURITY DEFINER function checks the caller itself.
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname ~ '(stock|rack)' AND p.prosecdef
    AND p.prosrc !~ '(private\.stock_actor\(|private\.stock_check_product_reader\(\)|auth\.uid\(\) IS NOT NULL)';
  IF found IS NOT NULL THEN problems := problems || ('Definer functions without an authorization check: ' || found); END IF;

  -- 8b. Product administration checks both the installation and the permission,
  -- in each of its functions.
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosrc ~ 'private\.stock_product_admin_(list|save|preview|confirm|discard)\('
    AND NOT (p.prosecdef AND p.prosrc ~ 'private\.stock_check_product_admin\(\)'
             AND p.prosrc ~ 'private\.stock_actor\(''manage'', ''products''\)');
  IF found IS NOT NULL THEN problems := problems || ('Product administration without its checks: ' || found); END IF;

  -- 9. No hard-coded user ids or Rhino addresses in Stock functions.
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.proname ~ '(stock|rack)'
    AND (p.prosrc ~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
      OR p.prosrc ~* 'rhinoautoglass');
  IF found IS NOT NULL THEN problems := problems || ('Stock functions with hard-coded ids or domains: ' || found); END IF;

  -- 10. Seeing the inventory needs stock.view.inventory (20261228000002). In the
  -- policies: a role and the permission, both, and no other way in. The list of
  -- areas and racks has two more, and only those: scan, and manage racks.
  SELECT string_agg(format('%s: %s', p.tablename, p.policyname), ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_policies p
  WHERE p.schemaname = 'public' AND p.cmd IN ('SELECT', 'ALL')
    AND p.tablename IN ('product_stock', 'stock_pieces', 'stock_piece_events', 'stock_areas', 'stock_racks')
    AND NOT CASE
      WHEN p.cmd = 'ALL' THEN p.tablename IN ('stock_areas', 'stock_racks')
        AND p.qual ~ 'user_has_permission\(''stock''::text, ''manage''::text, ''racks''::text\)' AND p.qual !~ '\mOR\M'
      ELSE p.permissive = 'PERMISSIVE' AND p.roles = '{authenticated}'
        AND p.qual ~ 'current_user_hierarchy_level\(\)[^>]*>= 10\) AND '
        AND p.qual ~ 'user_has_permission\(''stock''::text, ''view''::text, ''inventory''::text\)'
        AND (p.qual !~ '\mOR\M' OR p.tablename IN ('stock_areas', 'stock_racks')
          AND p.qual ~ '\mOR\M[^|]*''scan''::text, ''inventory''::text\)[^|]*$'
          AND pg_catalog.regexp_count(p.qual, '\mOR\M') = 1)
    END;
  IF found IS NOT NULL THEN problems := problems || ('Inventory policies that do not ask for stock.view.inventory: ' || found); END IF;
  SELECT string_agg(t, ', ') INTO found
  FROM unnest(ARRAY['product_stock', 'stock_pieces', 'stock_piece_events', 'stock_areas', 'stock_racks']) t
  WHERE (SELECT count(*) FROM pg_catalog.pg_policies p
         WHERE p.schemaname = 'public' AND p.tablename = t AND p.cmd = 'SELECT') <> 1;
  IF found IS NOT NULL THEN problems := problems || ('Inventory tables without exactly one read policy: ' || found); END IF;

  -- 10b. A function that runs as the owner skips those policies: each one that
  -- a signed-in person can call and that reads a piece, its history or a count
  -- asks for itself what it may answer. The two reads that need no view name the
  -- caller instead.
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY 1) INTO found
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND p.prosrc ~ 'public\.(stock_pieces|stock_piece_events|product_stock|stock_piece_counts|stock_hand_pieces|stock_hands|stock_movement_(places|people))\M'
    AND NOT (p.prosrc ~ 'private\.(stock_can_view\(\)|stock_scan_answer\(|stock_label_answer\()'
      OR p.oid = to_regprocedure('public.stock_own_hand()') AND p.prosrc ~ 'holder = v_actor'
      OR p.oid = to_regprocedure('public.stock_labels_to_print(uuid,bigint)') AND p.prosrc ~ 'actor = v_actor');
  IF found IS NOT NULL THEN problems := problems || ('Functions that answer with inventory without asking for stock.view.inventory: ' || found); END IF;

  IF cardinality(problems) > 0 THEN
    RAISE EXCEPTION 'Security invariants failed'
      USING DETAIL = array_to_string(problems, E'\n');
  END IF;
  RAISE NOTICE 'Security invariants passed';
END;
$$;

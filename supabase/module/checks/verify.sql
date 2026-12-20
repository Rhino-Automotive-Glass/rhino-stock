-- Stock module: installation verification. Read-only; raises listing every
-- problem. Run by scripts/stock-db.sh at the end of install and by `verify`.
--
-- Settings (set_config before running; all optional):
--   stock.verify.expect_empty = 'on'   also require a clean customer
--     installation: no Auth users, products, inventory rows, areas, racks,
--     labels, movements or pending requests (default provisioning).

DO $$
DECLARE
  problems text[] := '{}';
  missing text;
  v_source text;
  v_count bigint;
  t text;
BEGIN
  IF to_regclass('private.stock_module_state') IS NULL THEN
    RAISE EXCEPTION 'Stock is not installed by the module installer (no private.stock_module_state)';
  END IF;
  SELECT product_source INTO v_source FROM private.stock_module_state WHERE module = 'stock';
  IF v_source IS NULL THEN
    problems := problems || 'No installation record in private.stock_module_state'::text;
  END IF;

  -- Objects.
  SELECT string_agg(o, ', ') INTO missing FROM unnest(ARRAY[
    'public.product_stock', 'public.stock_areas', 'public.stock_racks', 'public.stock_pieces',
    'public.stock_piece_events', 'private.stock_put_down_requests', 'public.stock_piece_counts',
    'public.stock_hand_pieces', 'public.stock_hands', 'public.stock_movement_places',
    'public.stock_movement_people', 'private.stock_schema_migrations']) o
  WHERE to_regclass(o) IS NULL;
  IF missing IS NOT NULL THEN problems := problems || ('Missing relations: ' || missing); END IF;

  SELECT string_agg(f, ', ') INTO missing FROM unnest(ARRAY[
    'public.stock_manual_counts()', 'public.search_stock_products(text,integer)',
    'public.print_stock_labels(uuid,integer,uuid)', 'public.register_stock_piece(uuid,text,uuid,uuid)',
    'public.scan_stock_piece_in(bigint,text,uuid,text)', 'public.pick_up_stock_pieces(bigint[],uuid,boolean,bigint)',
    'public.put_down_stock_pieces(bigint[],text,uuid)', 'public.scan_stock_pieces_out(bigint[],text,uuid)',
    'public.correct_stock_piece_product(bigint,uuid,uuid)', 'public.reprint_stock_label(bigint,uuid)',
    'public.cancel_stock_label(bigint,uuid)', 'public.enforce_product_stock_permissions()',
    'private.stock_actor(text,text)', 'private.check_stock_counter()', 'private.snapshot_stock_places()',
    'private.sign_stock_place()', 'private.rename_counted_rack()', 'private.stock_check_product_reader()',
    'private.stock_like_prefix(text)', 'private.stock_product(uuid)', 'private.stock_product_search(text,integer)',
    'public.update_updated_at_column()']) f
  WHERE to_regprocedure(f) IS NULL;
  IF missing IS NOT NULL THEN problems := problems || ('Missing functions: ' || missing); END IF;

  -- The product interface is configured, and by the recorded source.
  IF to_regprocedure('private.stock_product(uuid)') IS NOT NULL
     AND (SELECT prosrc FROM pg_catalog.pg_proc WHERE oid = 'private.stock_product(uuid)'::regprocedure)
       LIKE '%not configured%' THEN
    problems := problems || 'The product interface is not configured'::text;
  END IF;
  IF v_source = 'standalone' AND (to_regclass('public.stock_products') IS NULL
     OR to_regprocedure('private.stock_put_product(text,text,boolean,text,jsonb,uuid)') IS NULL) THEN
    problems := problems || 'Standalone product source objects are missing'::text;
  END IF;
  IF v_source = 'standalone' AND EXISTS (
    SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'private') AND p.proname ~ '(stock|rack)' AND p.prosrc ~ 'product_codes') THEN
    problems := problems || 'A Stock function reads public.product_codes in a standalone installation'::text;
  END IF;

  -- Registration with Access: the application and exactly the eight permissions.
  IF NOT EXISTS (SELECT FROM public.connected_apps WHERE key = 'stock') THEN
    problems := problems || 'Application stock is not registered in Access'::text;
  END IF;
  SELECT string_agg(k, ', ') INTO missing FROM unnest(ARRAY[
    'view.inventory', 'create.inventory', 'adjust_inventory.inventory', 'approve.inventory',
    'delete.inventory', 'print.labels', 'scan.inventory', 'manage.racks']) k
  WHERE (SELECT count(*) FROM public.permissions WHERE app = 'stock' AND action || '.' || resource = k) <> 1;
  IF missing IS NOT NULL THEN problems := problems || ('Stock permissions missing or duplicated: ' || missing); END IF;
  SELECT string_agg(action || '.' || coalesce(resource, ''), ', ') INTO missing FROM public.permissions
  WHERE app = 'stock' AND (action, resource) NOT IN (('view', 'inventory'), ('create', 'inventory'),
    ('adjust_inventory', 'inventory'), ('approve', 'inventory'), ('delete', 'inventory'),
    ('print', 'labels'), ('scan', 'inventory'), ('manage', 'racks'));
  IF missing IS NOT NULL THEN problems := problems || ('Unexpected Stock permissions: ' || missing); END IF;

  -- Access's shared provisioning ledger, when this installation has one,
  -- records the same Stock files with the same checksums as Stock's own.
  IF to_regclass('private.platform_migrations') IS NOT NULL THEN
    EXECUTE $q$
      SELECT string_agg(s.version, ', ' ORDER BY s.version)
      FROM private.stock_schema_migrations s
      LEFT JOIN private.platform_migrations p ON p.module = 'stock' AND p.version = s.version
      WHERE p.checksum IS DISTINCT FROM s.sha256 $q$ INTO missing;
    IF missing IS NOT NULL THEN
      problems := problems || ('Stock files missing or different in private.platform_migrations: ' || missing);
    END IF;
  END IF;

  -- Default provisioning creates no business or user data.
  IF current_setting('stock.verify.expect_empty', true) = 'on' THEN
    FOREACH t IN ARRAY ARRAY['auth.users', 'public.user_roles', 'public.user_permissions', 'public.product_stock',
      'public.stock_areas', 'public.stock_racks', 'public.stock_pieces', 'public.stock_piece_events',
      'private.stock_put_down_requests', 'public.stock_products', 'public.product_codes'] LOOP
      IF to_regclass(t) IS NOT NULL THEN
        EXECUTE format('SELECT count(*) FROM %s', t) INTO v_count;
        IF v_count > 0 THEN
          problems := problems || format('%s has %s row(s) in what should be a clean installation', t, v_count);
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF cardinality(problems) > 0 THEN
    RAISE EXCEPTION 'Stock installation verification failed'
      USING DETAIL = array_to_string(problems, E'\n');
  END IF;
END;
$$;

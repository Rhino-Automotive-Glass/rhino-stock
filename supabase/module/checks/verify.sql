-- Stock module: installation verification. Read-only; raises listing every
-- problem. Run by scripts/stock-db.sh at the end of install and by `verify`,
-- and by the Phase 1C provisioner inside its installation transaction.
--
-- Database side only: objects, registration, and the migration history in
-- private.stock_schema_migrations and (when Access's provisioner created it)
-- private.platform_migrations. It cannot see files: comparing the recorded
-- checksums with the files of a checkout is `scripts/stock-db.sh verify`'s job
-- (docs/platform/standalone-provisioning.md, "Verification").
--
-- Settings (set_config before running; all optional):
--   stock.verify.scope = 'all' (default) | 'history'
--     'all' checks everything this release expects: objects, the product
--     interface, the registration and the history. 'history' checks only what
--     holds at any point of an installation's life, whatever the checkout:
--     the installation record, the installed product interface and both
--     ledgers. Use 'history' before applying a newer release's pending steps
--     (a newer verify.sql lists objects and permissions they have yet to add)
--     and inside a transaction that later migrations still follow; run 'all'
--     after the last step.
--   stock.verify.expect_empty = 'on'   also require a clean customer
--     installation: no Auth users, products, inventory rows, areas, racks,
--     labels, movements, pending requests, or previews, requests and records
--     of product administration (default provisioning).

DO $$
DECLARE
  problems text[] := '{}';
  missing text;
  v_source text;
  v_baseline text;
  v_version text;
  v_contract jsonb;
  v_count bigint;
  t text;
  v_scope constant text := coalesce(nullif(current_setting('stock.verify.scope', true), ''), 'all');
  req record;
  rec record;
BEGIN
  IF v_scope NOT IN ('all', 'history') THEN
    RAISE EXCEPTION 'stock.verify.scope must be all or history, not %', v_scope;
  END IF;
  IF to_regclass('private.stock_module_state') IS NULL THEN
    RAISE EXCEPTION 'Stock is not installed by the module installer (no private.stock_module_state)';
  END IF;
  SELECT product_source, baseline, version, access_contract INTO v_source, v_baseline, v_version, v_contract
  FROM private.stock_module_state WHERE module = 'stock';
  IF v_source IS NULL THEN
    problems := problems || 'No installation record in private.stock_module_state'::text;
  ELSIF v_version !~ '^[0-9]+\.[0-9]+\.[0-9]+$' OR v_baseline !~ '^[0-9]{14}$'
     OR v_contract IS NULL OR NOT v_contract ? 'contract' THEN
    problems := problems || format('Invalid installation record in private.stock_module_state (version %s, baseline %s, access contract %s)',
      v_version, v_baseline, coalesce(v_contract ->> 'contract', 'missing'));
  END IF;

  -- Objects and registration describe this release's target state: checked
  -- with scope 'all' (the default), skipped with scope 'history'.
  IF v_scope = 'all' THEN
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
      'public.update_updated_at_column()',
      -- 20261227000001: present in every installation, usable only in a standalone one.
      'public.stock_product_admin_capabilities()', 'public.list_stock_products(text,text,text,integer)',
      'public.create_stock_product(uuid,text,text,text,boolean)',
      'public.update_stock_product(uuid,uuid,text,text,text,boolean)',
      'public.set_stock_product_active(uuid,uuid,text,boolean)', 'public.preview_stock_product_batch(jsonb)',
      'public.confirm_stock_product_batch(uuid,uuid,text)', 'private.stock_product_admin_limits()',
      'private.stock_product_admin_state()', 'private.stock_check_product_admin()',
      -- 20261228000001, the same.
      'public.discard_stock_product_preview(uuid)',
      -- 20261228000002: seeing the inventory needs stock.view.inventory.
      'public.check_stock_scans(bigint[])', 'public.apply_stock_scan_batch(jsonb,text,uuid,jsonb)',
      'public.stock_own_hand()', 'public.stock_labels_to_print(uuid,bigint)',
      'private.stock_can_view()', 'private.stock_scan_answer(jsonb)',
      'private.stock_label_answer(public.stock_pieces,boolean)']) f
    WHERE to_regprocedure(f) IS NULL;
    IF missing IS NOT NULL THEN problems := problems || ('Missing functions: ' || missing); END IF;

    -- Product administration belongs to the standalone source, whole, and to no other.
    SELECT string_agg(o, ', ') INTO missing FROM (
      SELECT o, to_regclass(o) IS NOT NULL AS present FROM unnest(ARRAY['private.stock_product_previews',
        'private.stock_product_requests', 'private.stock_product_changes']) o
      UNION ALL
      -- By name: two of them take the row type of a table that only standalone has.
      SELECT 'private.' || f, EXISTS (SELECT FROM pg_catalog.pg_proc p
        WHERE p.pronamespace = to_regnamespace('private') AND p.proname = f)
      FROM unnest(ARRAY['stock_product_hash', 'stock_product_version', 'stock_product_json',
        'stock_product_admin_list', 'stock_product_plan', 'stock_product_digest', 'stock_product_answer',
        'stock_product_apply', 'stock_product_admin_save', 'stock_product_admin_preview',
        'stock_product_admin_confirm',
        'stock_product_admin_discard', 'stock_purge_product_previews']) f) AS x(o, present)
    WHERE present <> (v_source = 'standalone');
    IF missing IS NOT NULL THEN
      problems := problems || format('Product administration objects %s the %s product source: %s',
        CASE WHEN v_source = 'standalone' THEN 'missing from' ELSE 'that do not belong to' END, v_source, missing);
    END IF;
    IF to_regprocedure('private.stock_product_admin_state()') IS NOT NULL
       AND private.stock_product_admin_state() <> (CASE WHEN v_source = 'standalone' THEN 'supported' ELSE 'unsupported' END) THEN
      problems := problems || format('Product administration answers "%s" for the %s product source', private.stock_product_admin_state(), v_source);
    END IF;
  END IF;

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
  -- The installed adapter is the one the installation record names.
  IF to_regprocedure('private.stock_product(uuid)') IS NOT NULL AND v_source IN ('standalone', 'rhino')
     AND (SELECT prosrc !~ CASE v_source WHEN 'standalone' THEN 'public\.stock_products' ELSE 'public\.product_codes' END
          FROM pg_catalog.pg_proc WHERE oid = 'private.stock_product(uuid)'::regprocedure)
     OR v_source = 'rhino' AND to_regclass('public.stock_products') IS NOT NULL THEN
    problems := problems || format('The installed product interface is not the %s product source recorded in private.stock_module_state', v_source);
  END IF;

  IF v_scope = 'all' THEN
    -- Registration with Access: the application and exactly its permissions,
    -- the eight of register.sql and, with the standalone source only, the
    -- ninth of 20261227000001. Who holds them is the customer's business.
    IF NOT EXISTS (SELECT FROM public.connected_apps WHERE key = 'stock') THEN
      problems := problems || 'Application stock is not registered in Access'::text;
    END IF;
    SELECT string_agg(k, ', ') INTO missing FROM unnest(ARRAY[
      'view.inventory', 'create.inventory', 'adjust_inventory.inventory', 'approve.inventory',
      'delete.inventory', 'print.labels', 'scan.inventory', 'manage.racks']) k
    WHERE (SELECT count(*) FROM public.permissions WHERE app = 'stock' AND action || '.' || resource = k) <> 1;
    IF missing IS NOT NULL THEN problems := problems || ('Stock permissions missing or duplicated: ' || missing); END IF;
    IF v_source = 'standalone' AND (SELECT count(*) FROM public.permissions
        WHERE app = 'stock' AND action = 'manage' AND resource = 'products') <> 1 THEN
      problems := problems || 'Stock permission of the standalone product source missing or duplicated: manage.products'::text;
    END IF;
    SELECT string_agg(action || '.' || coalesce(resource, ''), ', ') INTO missing FROM public.permissions
    WHERE app = 'stock' AND NOT (v_source = 'standalone' AND action = 'manage' AND coalesce(resource, '') = 'products')
      AND (action, resource) NOT IN (('view', 'inventory'), ('create', 'inventory'),
      ('adjust_inventory', 'inventory'), ('approve', 'inventory'), ('delete', 'inventory'),
      ('print', 'labels'), ('scan', 'inventory'), ('manage', 'racks'));
    IF missing IS NOT NULL THEN problems := problems || ('Unexpected Stock permissions: ' || missing); END IF;
  END IF;

  -- Stock's migration history (private.stock_schema_migrations): exactly one
  -- baseline, one product-source and one registration record, named after the
  -- files of the module layout, plus one record per later migration.
  IF to_regclass('private.stock_schema_migrations') IS NULL THEN
    problems := problems || 'Missing private.stock_schema_migrations (Stock''s migration ledger)'::text;
  ELSIF v_source IS NOT NULL THEN
    FOR req IN SELECT * FROM (VALUES
        (v_baseline, 'baseline', 'supabase/module/baseline/stock.sql'),
        ('product-source', 'product_source', 'supabase/module/products/' || v_source || '.sql'),
        ('registration', 'registration', 'supabase/module/register.sql')) AS r(version, kind, name)
    LOOP
      SELECT m.kind, m.name INTO rec FROM private.stock_schema_migrations m WHERE m.version = req.version;
      IF NOT FOUND THEN
        problems := problems || format('Missing Stock ledger record %s (%s) in private.stock_schema_migrations', req.version, req.kind);
      ELSE
        IF rec.kind IS DISTINCT FROM req.kind THEN
          problems := problems || format('Stock ledger record %s has kind %s, expected %s', req.version, rec.kind, req.kind);
        END IF;
        IF rec.name IS DISTINCT FROM req.name THEN
          problems := problems || format('Stock ledger record %s names %s, expected %s', req.version, rec.name, req.name);
        END IF;
      END IF;
    END LOOP;

    SELECT string_agg(format('%s (%s, %s)', version, kind, name), '; ' ORDER BY version) INTO missing
    FROM private.stock_schema_migrations
    WHERE version NOT IN (v_baseline, 'product-source', 'registration') AND kind <> 'migration';
    IF missing IS NOT NULL THEN
      problems := problems || ('Unexpected Stock ledger records (one baseline, product-source and registration record only): ' || missing);
    END IF;

    SELECT string_agg(format('%s (%s)', version, name), '; ' ORDER BY version) INTO missing
    FROM private.stock_schema_migrations
    WHERE kind = 'migration' AND version NOT IN (v_baseline, 'product-source', 'registration')
      AND NOT (version ~ '^[0-9]{14}$' AND version > v_baseline
               AND name ~ ('^supabase/migrations/' || version || '_[A-Za-z0-9_-]+\.sql$'));
    IF missing IS NOT NULL THEN
      problems := problems || format('Invalid migration records (a 14-digit version after the baseline %s, named supabase/migrations/<version>_<name>.sql): %s', v_baseline, missing);
    END IF;

    SELECT string_agg(version, ', ' ORDER BY version) INTO missing
    FROM private.stock_schema_migrations WHERE sha256 !~ '^[0-9a-f]{64}$';
    IF missing IS NOT NULL THEN
      problems := problems || ('Invalid SHA-256 checksums in private.stock_schema_migrations: ' || missing);
    END IF;
  END IF;

  -- Access's shared provisioning ledger, when this installation has one,
  -- records exactly the same Stock files (module 'stock'): the same versions
  -- in both directions, the same checksums, and the file name without its
  -- directory. Rows of other modules are not Stock's and are not read.
  IF to_regclass('private.platform_migrations') IS NOT NULL
     AND to_regclass('private.stock_schema_migrations') IS NOT NULL THEN
    EXECUTE $q$
      SELECT string_agg(s.version, ', ' ORDER BY s.version) FROM private.stock_schema_migrations s
      WHERE NOT EXISTS (SELECT FROM private.platform_migrations p WHERE p.module = 'stock' AND p.version = s.version) $q$
      INTO missing;
    IF missing IS NOT NULL THEN
      problems := problems || ('Only in private.stock_schema_migrations, missing from private.platform_migrations (module stock): ' || missing);
    END IF;
    EXECUTE $q$
      SELECT string_agg(p.version, ', ' ORDER BY p.version) FROM private.platform_migrations p
      WHERE p.module = 'stock' AND NOT EXISTS (SELECT FROM private.stock_schema_migrations s WHERE s.version = p.version) $q$
      INTO missing;
    IF missing IS NOT NULL THEN
      problems := problems || ('Only in private.platform_migrations (module stock), missing from private.stock_schema_migrations: ' || missing);
    END IF;
    EXECUTE $q$
      SELECT string_agg(s.version, ', ' ORDER BY s.version) FROM private.stock_schema_migrations s
      JOIN private.platform_migrations p ON p.module = 'stock' AND p.version = s.version
      WHERE p.checksum IS DISTINCT FROM s.sha256 $q$
      INTO missing;
    IF missing IS NOT NULL THEN
      problems := problems || ('Checksums differ between private.stock_schema_migrations and private.platform_migrations for: ' || missing);
    END IF;
    EXECUTE $q$
      SELECT string_agg(format('%s (shared %s, expected %s)', s.version, p.name, regexp_replace(s.name, '^.*/', '')), '; ' ORDER BY s.version)
      FROM private.stock_schema_migrations s
      JOIN private.platform_migrations p ON p.module = 'stock' AND p.version = s.version
      WHERE p.name IS DISTINCT FROM regexp_replace(s.name, '^.*/', '') $q$
      INTO missing;
    IF missing IS NOT NULL THEN
      problems := problems || ('File names differ between the two ledgers: ' || missing);
    END IF;
  END IF;

  -- Default provisioning creates no business or user data.
  IF current_setting('stock.verify.expect_empty', true) = 'on' THEN
    FOREACH t IN ARRAY ARRAY['auth.users', 'public.user_roles', 'public.user_permissions', 'public.product_stock',
      'public.stock_areas', 'public.stock_racks', 'public.stock_pieces', 'public.stock_piece_events',
      'private.stock_put_down_requests', 'public.stock_products', 'public.product_codes',
      'private.stock_product_previews', 'private.stock_product_requests', 'private.stock_product_changes'] LOOP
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

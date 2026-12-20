-- Stock module: registration with Access (application and permissions).
--
-- Uses only the Access registration API (Access migration 20261221000000);
-- never writes Access tables directly. Both calls are create-only:
--   * the application is added if missing; an existing row (labels, URL,
--     active flag) is left as it is, except that an explicitly configured URL
--     (stock.install.app_url) is set;
--   * each permission is added if missing, and its default role grants are
--     applied ONLY when it is created. Running this again never restores a
--     grant an administrator removed, never duplicates a permission or grant,
--     and never touches user overrides or other applications.
-- A new Stock application is activated only when it is created with a URL.
-- A later Stock version that changes a default grant does it deliberately in
-- a migration with private.access_grant_role_permissions.
-- A fragment of the installation transaction (no BEGIN/COMMIT), after
-- checks/access-contract.sql.

DO $$
DECLARE
  v_url constant text := nullif(btrim(current_setting('stock.install.app_url', true)), '');
  v_app_new boolean;
  v_new text[] := '{}';
  p record;
BEGIN
  IF current_setting('stock.install.contract_ok', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Run checks/access-contract.sql first, in the same transaction';
  END IF;

  v_app_new := private.access_register_app('stock', 'Stock', 'Inventory and stock management', 'bg-amber-500', 70);
  IF v_url IS NOT NULL THEN
    PERFORM private.access_set_app_url('stock', v_url);
    IF v_app_new THEN
      PERFORM private.access_set_app_active('stock', true);
    END IF;
  END IF;

  -- The default role policy (docs/platform/module-registration.md). Every role
  -- views; viewer and approver do nothing else.
  FOR p IN
    SELECT * FROM (VALUES
      ('view', 'inventory', 'View Inventory', 'View inventory levels',
        ARRAY['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer']),
      ('create', 'inventory', 'Create Inventory Items', 'Add new inventory items',
        ARRAY['super_admin', 'admin', 'editor']),
      ('adjust_inventory', 'inventory', 'Adjust Inventory', 'Modify stock quantities',
        ARRAY['super_admin', 'admin', 'editor', 'quality_assurance']),
      ('approve', 'inventory', 'Confirm Inventory', 'Confirm counted inventory records',
        ARRAY['super_admin', 'admin', 'quality_assurance']),
      ('delete', 'inventory', 'Delete Inventory Items', 'Remove inventory items',
        ARRAY['super_admin', 'admin']),
      ('print', 'labels', 'Print QR Labels', 'Print, reprint and cancel QR labels for pieces',
        ARRAY['super_admin', 'admin', 'editor']),
      ('scan', 'inventory', 'Scan Pieces', 'Scan pieces into racks and out of stock',
        ARRAY['super_admin', 'admin', 'editor']),
      ('manage', 'racks', 'Manage Racks', 'Add, change and delete warehouse areas and racks',
        ARRAY['super_admin', 'admin'])
    ) AS perms(action, resource, display_name, description, roles)
  LOOP
    IF private.access_register_permission('stock', p.action, p.resource, p.display_name, p.description, p.roles) THEN
      v_new := v_new || ('stock.' || p.action || '.' || p.resource);
    END IF;
  END LOOP;

  PERFORM set_config('stock.install.registration', jsonb_build_object(
    'application_created', v_app_new, 'app_url', v_url, 'permissions_created', to_jsonb(v_new))::text, true);
  RAISE NOTICE 'Stock registration: application %, % new permission(s)%',
    CASE WHEN v_app_new THEN 'created' ELSE 'already registered' END, cardinality(v_new),
    CASE WHEN v_url IS NULL THEN ' (no STOCK_APP_URL: URL and activation left unchanged)' ELSE '' END;
END;
$$;

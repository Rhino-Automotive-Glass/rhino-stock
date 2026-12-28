-- Stock's registration with Access, and authorization through Access's own
-- resolution (role grants, individual grants, explicit denials). Runs on a
-- seeded module installation (tests/standalone/env.sh test-db). Rolls back.
BEGIN;

\ir ../../db/helpers.sql

CREATE FUNCTION pg_temp.matrix() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(g.name || ':' || g.perms, ' ' ORDER BY g.name COLLATE "C") FROM (
    SELECT r.name, string_agg(p.action || '.' || p.resource, ',' ORDER BY p.action || '.' || p.resource COLLATE "C") AS perms
    FROM public.roles r
    JOIN public.role_permissions rp ON rp.role_id = r.id
    JOIN public.permissions p ON p.id = rp.permission_id AND p.app = 'stock'
    GROUP BY r.name) g;
$$;

CREATE FUNCTION pg_temp.register() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('stock.install.contract_ok', 'on', true);
END $$;

DO $$
DECLARE
  -- The ninth belongs to the standalone product source only (20261227000001).
  v_standalone constant boolean := (SELECT product_source = 'standalone' FROM private.stock_module_state);
  every constant text := 'adjust_inventory.inventory,approve.inventory,create.inventory,delete.inventory,'
    || CASE WHEN v_standalone THEN 'manage.products,' ELSE '' END
    || 'manage.racks,print.labels,scan.inventory,view.inventory';
BEGIN
  -- The application, registered with this installation's URL and active.
  PERFORM pg_temp.eq('stock is registered once', (SELECT count(*) FROM public.connected_apps WHERE key = 'stock'), 1::bigint);
  PERFORM pg_temp.eq('its URL is this installation''s',
    (SELECT url ~ '^http://localhost:320[12]$' AND is_active FROM public.connected_apps WHERE key = 'stock'), true);
  -- Only Access and Stock: registering Stock registers nothing else.
  PERFORM pg_temp.eq('no unrelated applications',
    (SELECT string_agg(key, ',' ORDER BY key) FROM public.connected_apps), 'access,stock');
  PERFORM pg_temp.eq('no unrelated permissions',
    (SELECT string_agg(DISTINCT app, ',' ORDER BY app) FROM public.permissions), 'access,stock');

  -- This source's permission keys, once each.
  PERFORM pg_temp.eq('Stock permissions of this product source',
    (SELECT string_agg(action || '.' || resource, ',' ORDER BY action || '.' || resource COLLATE "C")
     FROM public.permissions WHERE app = 'stock'), every);
  PERFORM pg_temp.eq('permissions and default grants',
    (SELECT count(DISTINCT p.id) || '/' || count(rp.id) FROM public.permissions p
     LEFT JOIN public.role_permissions rp ON rp.permission_id = p.id WHERE p.app = 'stock'),
    CASE WHEN v_standalone THEN '9/28' ELSE '8/26' END);

  -- The default role matrix, exactly.
  PERFORM pg_temp.eq('default role matrix', pg_temp.matrix(),
    'admin:' || every
    || ' approver:view.inventory'
    || ' editor:adjust_inventory.inventory,create.inventory,print.labels,scan.inventory,view.inventory'
    || ' quality_assurance:adjust_inventory.inventory,approve.inventory,view.inventory'
    || ' super_admin:' || every
    || ' viewer:view.inventory');
END $$;

-- Re-registration is create-only: an administrator's change survives it.
DELETE FROM public.role_permissions WHERE permission_id = (
  SELECT id FROM public.permissions WHERE app = 'stock' AND action = 'print' AND resource = 'labels')
  AND role_id = (SELECT id FROM public.roles WHERE name = 'editor');
UPDATE public.connected_apps SET display_name = 'Inventario Cliente', is_active = false WHERE key = 'stock';
SELECT pg_temp.register();
SELECT set_config('stock.install.app_url', '', true);
\ir ../../../supabase/module/register.sql
DO $$
BEGIN
  PERFORM pg_temp.eq('a removed default grant is not restored',
    (SELECT count(*) FROM public.role_permissions rp JOIN public.permissions p ON p.id = rp.permission_id
     JOIN public.roles r ON r.id = rp.role_id
     WHERE p.app = 'stock' AND p.action = 'print' AND r.name = 'editor'), 0::bigint);
  PERFORM pg_temp.eq('the same permissions, and one grant less',
    (SELECT count(DISTINCT p.id) || '/' || count(rp.id) FROM public.permissions p
     LEFT JOIN public.role_permissions rp ON rp.permission_id = p.id WHERE p.app = 'stock'),
    (SELECT CASE product_source WHEN 'standalone' THEN '9/27' ELSE '8/25' END FROM private.stock_module_state));
  PERFORM pg_temp.eq('the installation''s own labels and activation stay',
    (SELECT display_name || '/' || is_active FROM public.connected_apps WHERE key = 'stock'), 'Inventario Cliente/false');
END $$;

-- Authorization goes through Access: role grants, individual grants, denials.
INSERT INTO public.user_permissions (user_id, permission_id, granted)
SELECT u.id, p.id, false FROM auth.users u, public.permissions p
WHERE u.email = 'admin@example.test' AND p.app = 'stock' AND p.action = 'print' AND p.resource = 'labels';
INSERT INTO public.user_permissions (user_id, permission_id, granted)
SELECT u.id, p.id, true FROM auth.users u, public.permissions p
WHERE u.email = 'viewer@example.test' AND p.app = 'stock' AND p.action = 'scan' AND p.resource = 'inventory';
INSERT INTO public.user_permissions (user_id, permission_id, granted)
SELECT u.id, p.id, true FROM auth.users u, public.permissions p
WHERE u.email = 'norole@example.test' AND p.app = 'stock' AND p.action = 'scan' AND p.resource = 'inventory';

DO $$
DECLARE
  v_piece bigint;
BEGIN
  -- super_admin prints (role grant).
  PERFORM pg_temp.act_as('super_admin');
  SELECT id INTO v_piece FROM public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid());
  PERFORM pg_temp.eq('super_admin prints', v_piece IS NOT NULL, true);

  -- An explicit denial beats admin's role grant, in the database and in
  -- what the app reads.
  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.fails('a denied admin cannot print',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid())$q$, '42501');
  PERFORM pg_temp.eq('the denial is in get_my_permissions',
    (SELECT count(*) FROM public.get_my_permissions() WHERE app = 'stock' AND action = 'print'), 0::bigint);
  PERFORM pg_temp.eq('the denial leaves the rest', public.user_has_permission('stock', 'manage', 'racks'), true);

  -- editor lost print through the role change above.
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.fails('editor without the role grant cannot print',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid())$q$, '42501');

  -- An individual grant lets a viewer scan.
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('a viewer with a scan grant scans',
    public.scan_stock_piece_in(v_piece, 'A14', gen_random_uuid()) ->> 'result', 'added');
  PERFORM pg_temp.fails('the viewer still cannot print',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid())$q$, '42501');
  PERFORM pg_temp.fails('nor search products',
    $q$SELECT * FROM public.search_stock_products('RQ', 5)$q$, '42501');
  PERFORM pg_temp.eq('a viewer reads pieces', (SELECT count(*) FROM public.stock_pieces) > 0, true);
  PERFORM pg_temp.eq('a viewer reads manual counts, masked',
    (SELECT count(*) || ':' || count(unidades) FROM public.stock_manual_counts()), '1:0');

  -- No role: nothing through role grants, and no reads (level 0). The app
  -- labels the person "viewer"; the database shows them nothing.
  PERFORM pg_temp.act_as('norole');
  PERFORM pg_temp.eq('no role: level 0', public.current_user_hierarchy_level(), 0);
  PERFORM pg_temp.eq('no role: only individual grants',
    (SELECT string_agg(action, ',') FROM public.get_my_permissions() WHERE app = 'stock'), 'scan');
  PERFORM pg_temp.eq('no role: no view permission', public.user_has_permission('stock', 'view', 'inventory'), false);
  PERFORM pg_temp.eq('no role: no pieces visible', (SELECT count(*) FROM public.stock_pieces), 0::bigint);
  PERFORM pg_temp.eq('no role: no history visible', (SELECT count(*) FROM public.stock_piece_events), 0::bigint);
  PERFORM pg_temp.eq('no role: no manual counts', (SELECT count(*) FROM public.stock_manual_counts()), 0::bigint);
  PERFORM pg_temp.eq('no role but a scan grant: sees racks to scan into',
    (SELECT count(*) FROM public.stock_racks) > 0, true);
  PERFORM pg_temp.fails('no role: no product search',
    $q$SELECT * FROM public.search_stock_products('RQ', 5)$q$, '42501');
  PERFORM pg_temp.fails('no role: cannot create a count',
    $q$INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
       VALUES ('X', 'A14', 1, 'norole@example.test', 'norole@example.test', 'norole@example.test')$q$, '42501');

  -- Signed out: nothing at all.
  PERFORM pg_temp.act_as('nobody');
  PERFORM pg_temp.fails('anon cannot read pieces', 'SELECT 1 FROM public.stock_pieces', '42501');
  PERFORM pg_temp.fails('anon cannot read manual counts', 'SELECT 1 FROM public.stock_manual_counts()', '42501');
  PERFORM pg_temp.fails('anon cannot search products', $q$SELECT 1 FROM public.search_stock_products('RQ', 5)$q$, '42501');
  PERFORM pg_temp.fails('anon cannot print',
    $q$SELECT public.print_stock_labels('10000000-0000-4000-8000-000000000001', 1, gen_random_uuid())$q$, '42501');
  PERFORM pg_temp.fails('anon cannot read racks', 'SELECT 1 FROM public.stock_racks', '42501');
  PERFORM pg_temp.fails('anon cannot reach private', 'SELECT 1 FROM private.stock_put_down_requests', '42501');

  -- Signed in, but never straight into the tables that functions own.
  PERFORM pg_temp.act_as('super_admin');
  PERFORM pg_temp.fails('no direct piece writes',
    $q$UPDATE public.stock_pieces SET status = 'sold'$q$, '42501');
  PERFORM pg_temp.fails('no direct history writes',
    $q$DELETE FROM public.stock_piece_events$q$, '42501');
  PERFORM pg_temp.fails('no private reads', 'SELECT 1 FROM private.stock_module_state', '42501');
  IF to_regclass('public.stock_products') IS NOT NULL THEN
    PERFORM pg_temp.fails('no product table access', 'SELECT 1 FROM public.stock_products', '42501');
  END IF;
  PERFORM pg_temp.fails('blind counts stay blind', 'SELECT unidades FROM public.product_stock', '42501');
  PERFORM pg_temp.owner();
END $$;

ROLLBACK;

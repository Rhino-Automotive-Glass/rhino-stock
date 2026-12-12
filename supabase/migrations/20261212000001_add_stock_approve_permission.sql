-- STEP 1 of 2. NOT applied yet. Apply by hand in the Supabase SQL editor,
-- BEFORE deploying the app version that reads Stock permissions. Without these
-- rows nobody, super_admin included, could confirm stock in that version:
-- user_has_permission() has no super_admin bypass.
--
-- The RBAC tables belong to Rhino Access and are shared by every Rhino app.
-- This only adds one Stock permission and its role grants (decided 2026-12-12):
--
--   role               view  create  adjust_inventory  approve  delete
--   super_admin        x     x       x                 NEW      x
--   admin              x     x       x                 NEW      x
--   editor             x     x       NEW
--   quality_assurance  x             NEW               NEW
--   approver           x
--   viewer             x
--
-- Safe to run twice.

BEGIN;

INSERT INTO public.permissions (app, action, resource, display_name, description)
VALUES ('stock', 'approve', 'inventory', 'Confirm Inventory', 'Confirm counted inventory records')
ON CONFLICT (app, action, resource) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON p.app = 'stock' AND p.resource = 'inventory'
WHERE (p.action = 'approve' AND r.name IN ('super_admin', 'admin', 'quality_assurance'))
   OR (p.action = 'adjust_inventory' AND r.name IN ('editor', 'quality_assurance'))
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Abort, and undo everything above, if any role ends up with other grants than
-- the table in the header.
DO $$
DECLARE
  actual text;
  expected constant text :=
    'admin:adjust_inventory,approve,create,delete,view '
    'approver:view '
    'editor:adjust_inventory,create,view '
    'quality_assurance:adjust_inventory,approve,view '
    'super_admin:adjust_inventory,approve,create,delete,view '
    'viewer:view';
BEGIN
  SELECT string_agg(g.name || ':' || g.actions, ' ' ORDER BY g.name COLLATE "C")
  INTO actual
  FROM (
    SELECT r.name, string_agg(p.action, ',' ORDER BY p.action COLLATE "C") AS actions
    FROM public.roles r
    JOIN public.role_permissions rp ON rp.role_id = r.id
    JOIN public.permissions p ON p.id = rp.permission_id
    WHERE p.app = 'stock' AND p.resource = 'inventory'
    GROUP BY r.name
  ) g;

  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Unexpected Stock grants: %', actual;
  END IF;
END $$;

COMMIT;

-- Rollback (only while no deployed app version needs "approve"):
-- BEGIN;
-- DELETE FROM public.role_permissions rp
-- USING public.roles r, public.permissions p
-- WHERE rp.role_id = r.id AND rp.permission_id = p.id
--   AND p.app = 'stock' AND p.resource = 'inventory'
--   AND p.action = 'adjust_inventory' AND r.name IN ('editor', 'quality_assurance');
-- DELETE FROM public.permissions
-- WHERE app = 'stock' AND resource = 'inventory' AND action = 'approve';
-- COMMIT;

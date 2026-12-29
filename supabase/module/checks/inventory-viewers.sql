-- Stock: people with a role in Access who do not see the inventory, and why.
-- Read-only. For any database with Access and Stock, the Rhino one included;
-- run it as the database owner, before applying
-- 20261228000002_stock_inventory_view_permission.sql: until that migration
-- they do see it. It lists e-mail addresses: keep the answer private.
--
--   psql "$DB_URL" -X -f supabase/module/checks/inventory-viewers.sql
--
-- No rows: nobody notices the migration. To let somebody see it again, change
-- the permission in Access (stock.view.inventory), never a policy here.
SELECT u.email,
       r.name AS role,
       CASE
         WHEN EXISTS (SELECT FROM public.user_permissions up WHERE up.user_id = u.id AND up.permission_id = p.id AND NOT up.granted)
           THEN 'denied to this person'
         ELSE 'not granted to the role, nor to this person'
       END AS why
FROM auth.users u
JOIN public.user_roles ur ON ur.user_id = u.id
JOIN public.roles r ON r.id = ur.role_id
CROSS JOIN (SELECT id FROM public.permissions WHERE app = 'stock' AND action = 'view' AND resource = 'inventory') p
WHERE EXISTS (SELECT FROM public.user_permissions up WHERE up.user_id = u.id AND up.permission_id = p.id AND NOT up.granted)
   OR NOT (EXISTS (SELECT FROM public.user_permissions up WHERE up.user_id = u.id AND up.permission_id = p.id AND up.granted)
        OR EXISTS (SELECT FROM public.user_roles own JOIN public.role_permissions rp ON rp.role_id = own.role_id
                   WHERE own.user_id = u.id AND rp.permission_id = p.id))
ORDER BY u.email, r.name;

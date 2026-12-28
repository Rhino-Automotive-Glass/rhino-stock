# Database ownership

Who creates, changes and secures each part of a customer database. "Owner" means the only module
allowed to create, alter or drop the object, and the one whose checks cover it.

| Part | Owner | Created by | Stock may |
|---|---|---|---|
| `auth.*`, API roles (`anon`, `authenticated`, `service_role`) | Supabase | the platform | read `auth.uid()`, `auth.jwt()`, `auth.role()` |
| `public.roles`, `permissions`, `role_permissions`, `user_roles`, `user_permissions`, `connected_apps`, `audit_logs`; `private.pending_user_removals`; authorization functions; registration API | Access | Access baseline + migrations | call the contract functions; register through the API; **never** insert or update these tables directly |
| `private.platform_migrations` | Access (provisioner) | Access's provisioner | insert its own rows (`module = 'stock'`) in the same transaction as each file |
| `public.update_updated_at_column()` | shared helper | in Rhino, older shared history; in a new installation Stock's baseline (Access's baseline does not define it) | create it only if missing, with no `EXECUTE` for API roles |
| Everything named `stock*` / `rack*`, `public.product_stock`, `public.enforce_product_stock_permissions()` | **Stock** | `supabase/module/baseline/stock.sql` (Path A) or `supabase/migrations/*` (Path B) | everything |
| `private.stock_module_state`, `private.stock_schema_migrations` | **Stock** | the installer | written only by `scripts/stock-db.sh` |
| `public.stock_products`, `private.stock_put_product` | **Stock** (standalone product source) | `products/standalone.sql` | everything |
| `private.stock_product_previews`, `stock_product_requests`, `stock_product_changes` and the private product administration functions | **Stock** (standalone product source) | migrations `20261227000001` and `20261228000001` (discard, clean-up), only there | everything |
| The scheduled job `stock-preview-cleanup` and the extension `pg_cron` it needs | the installation's operator | `supabase/module/maintenance/preview-cleanup.sql`, never the installer | nothing at run time |
| `public.product_codes` and the rest of Rhino Code | Rhino Code | Rhino Code | **read only**, and only inside the Rhino adapter |

## Schemas

- `public` — exposed through PostgREST. Every table has RLS. Stock grants are explicit and minimal
  (see [security model](security-model.md)).
- `private` — never exposed (`USAGE` revoked from API roles). Shared by Access and Stock; Stock names
  everything there `stock_*`.

## Naming rule

Every Stock object has `stock` or `rack` in its name (legacy exceptions: `product_stock` and its
`inventory_*` constraints/indexes, `enforce_product_stock_permissions`). The catalog fingerprint
(`checks/catalog.sql`, scope `stock`) selects Stock objects by this rule.

## Upgrade ordering

1. Access first: its baseline, then its migrations (its ledger).
2. Stock's contract check, against the Access that is there.
3. Stock's files: baseline (new installs) or pending migrations (both paths), in version order.
4. Registration last: create-only, so it never overwrites an administrator's changes.

A Stock migration that needs a newer Access states it in its guard (`DO $$ … RAISE …`) and in
`module.json` (`requires.modules.access.minimumMigration`).

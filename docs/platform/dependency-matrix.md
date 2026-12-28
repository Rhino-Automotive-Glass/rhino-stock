# Stock database dependency matrix (Phase 1B audit)

Every database object Stock uses or creates, where it comes from, and what Phase 1B did with it.
Sources: `supabase/migrations/*` (12 files: 3 early `product_stock` files and 9 Stock migrations 20261212000001 → 20261220000001), the app
(`src/`), the Rhino Code schema copy (`../rhino-product-code-description/supabase/e2e/schema.sql`),
rhino-access (Phase 1A; working tree `31054b0` + uncommitted work at audit time, since merged as `3f107aa`), and production's
catalog, read once with `supabase db query --remote=… --read-only` (metadata only, no rows).

Classifications:

| Code | Meaning |
|---|---|
| **AC** | Access core dependency — provided by Access, consumed through its contract |
| **SO** | Stock-owned — created, migrated and secured by Stock |
| **PI** | Product interface dependency — reached only through `private.stock_product*` |
| **RI** | Optional Rhino integration — present only where Rhino runs |
| **LC** | Legacy compatibility — kept so the Rhino database and the standalone baseline stay identical |
| **CR** | Candidate for removal — kept now, listed for a later decision |

## Database objects Stock consumes

| Object | Used by | Class | Phase 1B |
|---|---|---|---|
| `public.user_has_permission(text,text,text)` | RLS policies, `private.stock_actor`, `private.stock_check_product_reader`, trigger `enforce_product_stock_permissions` (20 references) | AC | Required by `checks/access-contract.sql` (signature + `boolean` + `EXECUTE` for `authenticated`) |
| `public.current_user_hierarchy_level()` | read policies `>= 10` on Stock tables (10 references) | AC | Required by the contract check |
| `public.get_my_permissions()` | app: `src/app/lib/auth/permissions.ts` | AC | Required by the contract check |
| `public.user_roles` → `public.roles(name)` | app: `src/app/lib/auth/user.ts` (role label only) | AC | Required (table + columns) |
| `public.permissions`, `public.role_permissions`, `public.roles` | Rhino migrations 20261212000001, 20261212000003 and 20261214000001 insert rows directly | AC (data), LC (direct inserts) | Standalone: rows created only through `private.access_register_permission` (`register.sql`). Rhino migrations unchanged (history) |
| `public.connected_apps` | launcher entry `stock` | AC | Standalone: `private.access_register_app`, `access_set_app_url`, `access_set_app_active` |
| `private.access_register_*`, `access_set_app_*` | `supabase/module/register.sql` | AC | Required since Access `20261221000000`; missing → install refused (55000, hint names the migration) |
| `private.platform_migrations` | installer ledger rows (`module = 'stock'`) | AC (optional) | Used when Access's provisioner created it; checked by `verify.sql`. Defined by Access's published contract (`supabase/module.json` → `provisioningLedger`), never here |
| `auth.uid()`, `auth.jwt()`, `auth.role()`, `auth.users` | actor e-mail (`auth.jwt() ->> 'email'`), RLS | AC (Supabase Auth) | Required by the contract check |
| roles `anon`, `authenticated`, `service_role` | grants | AC (Supabase) | Required; `service_role` gets nothing on Stock objects |
| `public.update_updated_at_column()` | trigger `update_inventory_updated_at` on `product_stock` | LC (shared helper, created by whichever app came first) | Baseline creates it only if missing, revoked from API roles |
| `public.product_codes` (Rhino Code) | before 1B: `print_stock_labels`, `correct_stock_piece_product` (8 references) | PI + RI | Now read only by the Rhino adapter (`private.stock_product`, `private.stock_product_search`). Absent in standalone installs |
| Rhino Code HTTP API `code.app.rhinoautoglass.mx/api/products/search` | before 1B: `src/app/api/inventory/search/route.ts`, forwarding the user's access token | RI | **Removed.** Search is `public.search_stock_products` in the installation's own database |

## Stock-owned objects

| Object | Class | Notes |
|---|---|---|
| `public.product_stock` (manual counts) | SO + LC | Legacy names kept: `inventory_pkey`, `idx_inventory_*`, columns `etiquetado`, `ubicacion`, … (production shape) |
| `public.stock_areas`, `public.stock_racks` | SO | Racks unique across areas; `stock_pieces.ubicacion` references `stock_racks.name ON UPDATE CASCADE` |
| `public.stock_pieces`, `public.stock_piece_events` | SO | Written only by `SECURITY DEFINER` functions |
| `private.stock_put_down_requests` | SO | Replays of put-downs (20261219000002) |
| Views `stock_piece_counts`, `stock_hand_pieces`, `stock_hands`, `stock_movement_places`, `stock_movement_people` | SO | `security_invoker` |
| Public RPCs (11, see `supabase/module/module.json`) | SO | `EXECUTE` for `authenticated` only |
| `private.stock_actor`, `check_stock_counter`, `sign_stock_place`, `rename_counted_rack`, `snapshot_stock_places` | SO | Not executable by API roles |
| `public.enforce_product_stock_permissions()` trigger function | SO + LC | Lives in `public` for historical reasons; not executable by `anon`/`PUBLIC` |
| `private.stock_product(uuid)`, `private.stock_product_search(text,int)`, `private.stock_like_prefix`, `private.stock_check_product_reader`, `public.search_stock_products` | SO (product interface) | New in 1B (Path B: migration 20261220000001) |
| `public.stock_products`, `private.stock_put_product`, `private.stock_keep_referenced_product` | SO (standalone source) | Only with `STOCK_PRODUCT_SOURCE=standalone` |
| The seven product administration functions (`public.list_stock_products`, `create_stock_product`, …), `private.stock_product_admin_state`, `_limits`, `private.stock_check_product_admin` | SO | Migration `20261227000001`, every installation; usable only with the standalone source |
| `private.stock_product_previews`, `_requests`, `_changes` and the other private `stock_product_*` administration functions | SO (standalone source) | Same migration, only where the installation record says `standalone`; needs Access's `private.access_register_permission` |
| `public.discard_stock_product_preview` | SO | Migration `20261228000001`, every installation; usable only with the standalone source |
| `private.stock_product_admin_discard`, `private.stock_purge_product_previews`, index `stock_product_changes_preview_idx` | SO (standalone source) | Same migration. Scheduling the clean-up is optional and uses `pg_cron`, or any scheduler that connects as the owner |
| `private.stock_module_state`, `private.stock_schema_migrations` | SO | Module ledger; only in module installations |

## App-level dependencies (not database, recorded for later phases)

| Dependency | Where | Class | Phase |
|---|---|---|---|
| QR address `https://stock.app.rhinoautoglass.mx/p/<id>` | `src/app/lib/pieces/labels.ts` | RI (printed on real labels) | Unchanged (must not change). Configurable domain: Phase 2 |
| Auth cookie domain `*.app.rhinoautoglass.mx` | `@rhino-automotive-glass/auth-ui` `getAuthCookieOptions` | RI | Phase 2 |
| Redirect `rhino-stock.vercel.app` → Rhino domain | `next.config.ts` | RI | Applies only to that host; Phase 2 |
| "Rhino Stock" titles, auth layout branding | `src/app/**` | RI | Out of scope (branding) |
| `@rhino-automotive-glass/auth-ui` package (GitHub Packages) | `package.json` | RI | Phase 2/3 |
| `csv-parse` 7.0.3, `yauzl` 3.4.0 (with `pend` 1.2.0), `sax` 1.6.1, from npm, exact versions | `src/app/lib/products/import/{csv,xlsx}.ts`, server only | Third party; no install scripts ([why these](phase-3c-handoff.md)) | Phase 3C |

## Candidates for removal (not removed in 1B)

| Item | Why it is a candidate | Why it stays now |
|---|---|---|
| `service_role` grants on Stock objects in the Rhino database (15 facts) | Supabase default privileges; Stock never uses `service_role` | Production compatibility; removing them is a production change (not in scope) |
| Read policies on `current_user_hierarchy_level() >= 10` instead of `stock.view.inventory` | Equivalent only while every role holds `view` (Access hand-off, open point) | Behaviour change; needs a product decision |
| Direct inserts into `permissions`/`role_permissions` in Rhino migrations | Superseded by Access's registration API | Applied history: never rewritten |
| `public.enforce_product_stock_permissions` in `public` | Trigger functions belong in `private` | Rename = catalog change on production |
| Legacy `inventory_*` index/constraint names | Naming | Catalog identity with production |

## Discrepancies found against production metadata

None. The Stock catalog fingerprint (`supabase/module/checks/catalog.sql`, scope `stock`, 212 facts:
relations, columns, constraints, indexes, triggers, policies, views, grants, column grants, functions
with body md5, `EXECUTE` privileges) read from production on 2026-12-19 is identical to the repository
replay through `20261219000002`. Saved as `tests/standalone/fixtures/catalog-rhino-before-20261220000001.txt`.
`20261220000001` (product interface) is **not** in production.

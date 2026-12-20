# Phase 1C hand-off: Stock's module interface

What a platform provisioner needs to install, upgrade and check Stock without knowing Stock's
internals. Everything below is in `supabase/module/module.json` (read it, don't hard-code it) and
implemented today by `scripts/stock-db.sh`.

| Item | Stock's answer |
|---|---|
| Module id | `stock` |
| Module version | `module.json → version` (`1.0.0`) |
| Supported Access versions | `requires.modules.access`: baseline `20261220002000`, minimum migration `20261221000000`, contract `access-authorization-v1+registry-v1` |
| Other dependencies | Supabase Auth (`auth.users`, `auth.uid()`, `auth.jwt()`, `auth.role()`), roles `anon`/`authenticated`/`service_role`, PostgreSQL ≥ 15, no extensions. Product source `rhino` additionally requires Rhino Code's `public.product_codes` installed first |
| Entry point | `scripts/stock-db.sh install` with `DB_URL`, or the same steps from `module.json → install.order` executed by the provisioner as the database owner |
| Configuration | required `STOCK_PRODUCT_SOURCE` (`standalone`\|`rhino`, no default); optional `STOCK_APP_URL` |
| Registration | `register.sql`, through Access's API; create-only; requires the contract check in the same transaction |
| Ordering | after Access (and after Rhino Code when `rhino`); inside Stock: settings → contract check → baseline → product source → registration → ledger → verify, one transaction; then later migrations, one transaction each |
| Validation | `checks/access-contract.sql` before; `checks/verify.sql` after (also `--expect-empty` for a clean install); `checks/security.sql` |
| Status detection | `stock-db.sh status`: `none` (not installed), `installed:<version>:<source>`, `rhino-managed` (Stock tables without ledger = the Rhino database, hands off), `broken` (ledger without its row) |
| Upgrade | `stock-db.sh install` on an installed database: contract check, registration (create-only), pending migrations after the cut-off, oldest first |
| Drift detection | baseline sha256 in the ledger; applied-migration sha256; ledger rows for files missing from the checkout; `stock-db.sh drift` (live catalog vs `expected/catalog-<source>.txt`); platform-ledger consistency in `verify.sql` |
| Failure recovery | every unit is one transaction: a failure leaves the database as before that unit. Fresh install: all or nothing. Upgrade: completed migrations stay, the failed one is rolled back; fix and re-run. A product source cannot be switched (refused) |
| Ledger | Stock's own (`private.stock_module_state`, `private.stock_schema_migrations`) plus rows in Access's `private.platform_migrations` (`module = 'stock'`) when it exists |

## Expected results after a clean install

- `stock-db.sh verify --expect-empty` passes; `security` passes; `drift` reports no drift.
- `connected_apps.stock` exists (active with a URL, or inactive without one); 8 `stock.*` permissions; 26 role grants.
- No users, products, areas, racks, labels, events, counts.

## What Phase 1C must still provide

1. A target validator for hosted projects (Stock's installer accepts only local URLs on purpose).
2. A shared security check across modules: Access's `tests/security.sql` rejects views it has not
   reviewed (Stock's five `security_invoker` views); Stock's check reports other modules' private
   tables without RLS. Agree on per-module reviewed lists.
3. Product loading for standalone customers (no importer in 1B): today `private.stock_put_product`
   as the owner.
4. Per-customer app configuration (Supabase URL/key are env; QR domain and cookie domain are Phase 2).
5. Running Stock's later migrations on Rhino production remains manual (Path B), outside the provisioner.

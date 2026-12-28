# Stock's registration with Access

`supabase/module/register.sql` registers Stock through Access's owner-only API
(`20261221000000_access_module_registry.sql`). It never writes Access tables directly.

## What it registers

Application: key `stock`, name `Stock`, description `Inventory and stock management`, color
`bg-amber-500`, order 70. URL from `STOCK_APP_URL` (optional, `access_set_app_url`); a new app with
a URL is activated (`access_set_app_active`), one without a URL stays inactive (Access's default).

Permissions (key = `stock.<action>.<resource>`), default roles applied **only when the permission is
created**:

| Key | Display name | Default roles |
|---|---|---|
| `stock.view.inventory` | View Inventory | super_admin, admin, editor, quality_assurance, approver, viewer |
| `stock.create.inventory` | Create Inventory Items | super_admin, admin, editor |
| `stock.adjust_inventory.inventory` | Adjust Inventory | super_admin, admin, editor, quality_assurance |
| `stock.approve.inventory` | Confirm Inventory | super_admin, admin, quality_assurance |
| `stock.delete.inventory` | Delete Inventory Items | super_admin, admin |
| `stock.print.labels` | Print QR Labels | super_admin, admin, editor |
| `stock.scan.inventory` | Scan Pieces | super_admin, admin, editor |
| `stock.manage.racks` | Manage Racks | super_admin, admin |

8 permissions, 26 grants: the same matrix as Rhino production (Access's
`tests/fixtures/rhino-registry.expected.tsv`).

### Only with the standalone product source

| Key | Display name | Default roles |
|---|---|---|
| `stock.manage.products` | Manage Products | super_admin, admin |

A fresh standalone installation has 9 permissions and 28 grants; one with the rhino source has 8 and
26. The ninth is registered by the migration `20261227000001_stock_product_admin.sql`, through the same
API, not by `register.sql`: `register.sql` is the same file for both sources, and only the database
knows which one it has. `module.json` lists it under `provides.bySource`; `provides.permissions` stays
the eight of `register.sql`.

Its two default grants are made when the permission is created, once. An upgrade adds them to an
installation that never had the permission; it adds nothing to one where the permission already
exists, and no later install, refresh or migration gives back a grant that an administrator removed
(`npm run test:product-upgrade`).

## Guarantees (tested)

| Guarantee | How | Test |
|---|---|---|
| Repeatable | every call is create-only; `install` re-runs it only when `register.sql` changed (a refresh) or a new `STOCK_APP_URL` is given | `stock-db.sh install` twice: same catalog, ledgers and Access rows (integrity case 26) |
| Refresh is guarded | the registration checksum is updated in both ledgers in the refresh's own transaction, only where it still holds the previous checksum; a missing or conflicting record stops the install before any change | integrity cases 06, 10, 25, 28, 29 |
| No duplicates | Access's unique `(app, action, resource)`; create-only API | `tests/standalone/db/registration.sql` |
| No escalation | defaults only at creation; Stock never calls `access_grant_role_permissions` on an existing key | same: a removed default grant (editor `print.labels`) is not restored |
| Customer changes survive reinstall | display name and activation of `connected_apps.stock` are not overwritten | same: `Inventario Cliente/false` survives |
| Overrides and denials respected | resolution is Access's `user_has_permission` | same: admin with a denial cannot print (DB 42501, API 403); a viewer with an individual grant can scan |
| Only Access + Stock registered | no other app or permission appears | same: apps `access,stock`, permission apps `access,stock` |
| URL configurable per customer | `STOCK_APP_URL` | isolation test: A registered `localhost:3201`, B `localhost:3202` |

Unknown in Phase 1B, left to Access: who may change Stock's grants later (Access's admin UI) and
how a customer's custom role would receive Stock permissions (Access's `access_grant_role_permissions`
by the owner).

## Rhino (Path B)

The Rhino database already has these rows from the historical Stock migrations (20261212000001,
20261212000003, 20261214000001), which inserted them directly. They are history and stay as they
are; `register.sql` is never run there.

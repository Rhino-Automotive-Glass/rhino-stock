# Stock as a platform module

Read this before touching `supabase/module/`, `scripts/stock-db.sh`, `tests/standalone/`, the
shared ledger, or anything a new customer installs. Humans' version: `docs/platform/` (start with
`architecture.md`), evidence in `PHASE-1B-VERIFICATION.md`.

## The two lives of the same code

| | Path B: Rhino production | Path A: a new customer |
| --- | --- | --- |
| Database | One Supabase project shared by every Rhino app (`uzgomevojvzdzfunjhdr`) | One Supabase project per customer: Access + Stock, no `tenant_id`; isolation is the project |
| How Stock gets there | `supabase/migrations/*`, applied by hand by the owner | `scripts/stock-db.sh install`: baseline + product source + registration, then every migration after the cut-off |
| Products | `rhino` adapter over Rhino Code's `public.product_codes` | `standalone` adapter: Stock's own `public.stock_products` (administered through the Phase 3A functions with `stock.manage.products`, screen `/productos` of Phase 3B, CSV and XLSX import `/productos/importar` of Phase 3C) |
| Ledger | none (the installer refuses this database: "Stock tables but no module ledger") | `private.stock_module_state`, `private.stock_schema_migrations`, plus Access's `private.platform_migrations` |

Access is the core: roles, permissions, `connected_apps`, `user_has_permission()`, the registration
API (`private.access_register_*`, Access migration `20261221000000`). Stock never creates
authorization of its own; `register.sql` registers its 8 `stock.*` permissions through that API, and
migration `20261227000001` a ninth, `stock.manage.products`, only with the standalone source (fresh
totals 9/28 and 8/26 permissions/grants; `module.json` → `provides.bySource`).

## The module

`supabase/module/module.json` is the contract. Read it; never hard-code what it says.

| File | Role |
| --- | --- |
| `baseline/stock.sql` | All of `supabase/migrations/*` up to cut-off `20261220000001`, minus Rhino-only objects. `npm run test:equivalence` proves it equals the replay |
| `products/rhino.sql`, `products/standalone.sql` | The two adapters behind `private.stock_product(uuid)` / `private.stock_product_search(text, int)` |
| `register.sql` | Permissions + launcher entry through Access's API. Create-only; the only file allowed to change after install (install refreshes it) |
| `checks/access-contract.sql` | Prerequisites; refuses with SQLSTATE 55000 and names the missing Access migration |
| `checks/verify.sql`, `security.sql`, `catalog.sql` | Read-only checks |
| `checks/activation.sql`, `inventory-viewers.sql` | The operator's read-only checks before activation, and who does not see the inventory (`docs/deployment/activation-readiness.md`). With standalone products, `STOP` until the one published `pg_cron` job succeeded in the last 20 minutes |
| `expected/catalog-{rhino,standalone}.txt` | Catalog fingerprints `stock-db.sh drift` compares against |
| `maintenance/preview-cleanup.sql` | Run once by an operator, never by the installer: schedules the clean-up of import previews with `pg_cron`. Run again it leaves one job, but does not turn on one that is off: `cron.unschedule` first |

Installer (`DB_URL=… STOCK_PRODUCT_SOURCE=standalone|rhino [STOCK_APP_URL=…] bash scripts/stock-db.sh <cmd>`):
`plan`, `check`, `install`, `status`, `verify [--database-only] [--expect-empty]`, `security`,
`catalog`, `drift`. Only local targets (127.0.0.1/localhost). All but `install` are read-only.
No default product source: missing value refuses.

## Product administration (Phase 3A)

Contract: `docs/platform/phase-3a-handoff.md`. Migration `20261227000001_stock_product_admin.sql`. Cancelling a
preview and its clean-up: `20261228000001_stock_product_preview_discard.sql`, `docs/platform/phase-3-fixes-handoff.md`.

- Seven public functions exist everywhere; the private extension, its three tables and the permission
  only where `private.stock_module_state` says `standalone`. Elsewhere they raise `55000`
  `{"code": "unsupported"}`. The app asks `stock_product_admin_capabilities()` first.
- One validation (`private.stock_product_plan`), one writer (`private.stock_product_apply`), one lock
  (`SHARE ROW EXCLUSIVE` on `public.stock_products`, taken before reading). A new way to change products
  goes through all three. Never use `private.stock_put_product` for it: it clears metadata.
- Discarding and confirming a preview meet on its row lock (`FOR UPDATE`); a discarded one is left empty and expired,
  not deleted, so asking again gets the same answer. Only `private.stock_purge_product_previews` deletes.
- Refusals carry a JSON object in the error's `DETAIL` (`code`, `errors`); never put metadata there.
- A change for one product source only: copy that migration's guarded `DO … EXECUTE` block.

## Integrity rules (never bend them)

- Every applied file's SHA-256 is recorded in both ledgers. `verify` and `install` compare the
  checkout with them and stop before changing anything when they differ.
- So once any database applied a migration, the baseline or a product source, that file is frozen.
  A fix is a new migration with a newer version than every applied one.
- Never repair a history by rewriting a checksum or inserting ledger rows. Recovery is manual and
  described in `docs/platform/standalone-provisioning.md` → Recovery.
- In `private.platform_migrations`, touch only rows with `module = 'stock'`. Never read, change or
  reinterpret Access's or another module's rows.
- A catalog change on purpose: regenerate `expected/catalog-*.txt` from fresh customers A and B
  (`stock-db.sh catalog`) and review the diff in the PR.

## The shared ledger comes from Access

`private.platform_migrations` belongs to Access. Its definition is the file Access's
`supabase/module.json` publishes as `provisioningLedger` (contract v1, needs rhino-access `f1372c2`
or later; older checkouts are refused on purpose). `tests/standalone/access-contract.mjs` checks the
manifest, the file and Access's install plan before anything is reset.

- Never copy that SQL into this repo or read it out of Access's shell scripts.
- A failed lookup stops. `ACCESS_LEDGER=off` is the one explicit way to a ledger-free install.
- `scripts/stock-db.sh` still accepts a database without the shared ledger (it writes only its own);
  the test environments are what insist on it.

## Disposable customer environments

`bash tests/standalone/env.sh <command> [customer-a|customer-b]` (default customer-b; npm aliases
`db:start`, `db:stop`, `db:provision`, `db:rebuild`, `db:seed:test`, `test:standalone:*`).

| Env | Product source | API / DB ports | Registered app URL |
| --- | --- | --- | --- |
| `customer-a` | `rhino`, over a synthetic `product_codes` fixture | 59611 / 59612 | :3201 |
| `customer-b` | `standalone` | 59621 / 59622 | :3202 |
| `tests/stack` (Rhino replay, `npm run test:db`) | Rhino Code schema copy | 59421 / 59422 | app on :3100 |
| `tests/standalone/legacy` (`STOCK_STACK_DIR=…`) | replay, separate project | 59631 / 59632 | |

Commands: `start stop urls reset provision seed rebuild prereq test-db load test-api test-e2e security
serve target`. `reset`, `rebuild`, `prereq`, `test-db`, `load` wipe that environment's database. `serve` runs
the app on its own port (3201, 3202) against it; `target` writes the file for `STOCK_TEST_TARGET` (read-only suites,
`npm run test:target`). Every command checks it is talking to its own local port. Each
environment has its own JWT signing key, so a session from one is invalid in the other. A rebuild takes
about 15 s. Sibling repo locations: `ACCESS_REPO` (default `../rhino-access`), `RHINO_SCHEMA`.

These environments may already be running with somebody's data, and the suites erase their target. To test beside them, use a clone (with
clones of the sibling repos next to it, and no `.env*` file) and change only `project_id` and the ports in the three `config.toml` files:
the project of a customer must still start with `rhino-stock-1b-`, and the app ports 3201 and 3202 stay. Afterwards
`supabase stop --no-backup --workdir <dir>` for each of yours, and no other.

## Platform (Phase 1C) and later phases

- `../brilliant-platform-database` is the provisioner that will install Access + Stock for customers.
  It pins Stock and Access revisions and file checksums in its lock. Stock's side of that contract:
  `docs/platform/phase-1c-handoff.md` (install order, ledger writes, checksums, refresh, status).
- Changing anything under `supabase/module/` or a migration changes Stock's fingerprints: list the
  files and new checksums in the hand-off (§9) so Platform's owner can update the lock. Never edit
  Platform's lock from here.
  Tests are pinned only in part: `tests/standalone/*.sh` are not, `tests/standalone/{db,fixtures}` are.
- Done on Stock's side, each with its hand-off in `docs/platform/`: settings, QR origin and cookies per
  installation (2B), product administration and import (3A to 3C), the inventory permission (4A), activation
  that waits for the clean-up (5, `phase-5-stock-activation-handoff.md`). Rhino's QR address never changes.
- Still open: installing on a hosted project (Platform's executor; `stock-db.sh` stays local-only), `pg_cron` on one,
  and a printed label of another customer read by a real phone.

# Standalone provisioning (Path A)

How to install Stock on a new customer's database, and the disposable local environments used to
prove it. Nothing here touches the Rhino project: every command refuses a database that is not on
`127.0.0.1`/`localhost`.

## Requirements

Docker, Supabase CLI (tested with 3.0.0), `psql`, Node (for `module.json`), a checkout of
**rhino-access** next to this repository (or `ACCESS_REPO=/path`). Rhino Code is not needed.

## Installer: `scripts/stock-db.sh`

```bash
DB_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres \
STOCK_PRODUCT_SOURCE=standalone \           # or rhino; no default
STOCK_APP_URL=https://stock.customer.example \   # optional: launcher URL
bash scripts/stock-db.sh install
```

| Command | Effect |
|---|---|
| `plan` | Prints the install order (no connection) |
| `check` | Access contract check, rolled back |
| `install` | Fresh database: one transaction = settings → `checks/access-contract.sql` → `baseline/stock.sql` → `products/<source>.sql` → `register.sql` → ledger rows → `checks/verify.sql`. Then each migration after the cut-off in its own transaction. Installed database: contract check + create-only registration + pending migrations |
| `status` | Ledger, registration, permissions, platform ledger |
| `verify [--expect-empty]` | Post-install verification; `--expect-empty` also requires no users, products or inventory |
| `security` | Security invariants (read-only) |
| `catalog [stock\|all]` | Catalog fingerprint |
| `drift` | Compares the live Stock catalog with `supabase/module/expected/catalog-<source>.txt` |

Refusals (nothing is changed):

| Situation | Message |
|---|---|
| Non-local `DB_URL` | `refusing …: Phase 1B installs only into a local disposable database` |
| `STOCK_PRODUCT_SOURCE` missing/invalid | `set STOCK_PRODUCT_SOURCE to standalone or rhino (there is no default)` |
| No Access, or Access without the registry migration | `Stock cannot be installed: Access prerequisites are missing or incompatible` + list + hint `20261221000000` |
| `rhino` without `public.product_codes` (or wrong columns) | adapter guard, 55000, hint to use `standalone` |
| Stock tables without the module ledger (the Rhino database) | `looks like the existing Rhino database … Never apply the standalone baseline to it` |
| Re-run with another product source | `switching sources is not supported` |
| Changed baseline file after install | `baselines never change after release` |

A failed install leaves no Stock object behind (single transaction; tested by `npm run test:prereq`).

## Disposable customer environments

`tests/standalone/env.sh <command> [customer-a|customer-b]` (default `customer-b`):

| Env | Project id | API / DB ports | App URL registered | Product source |
|---|---|---|---|---|
| `customer-a` | `rhino-stock-1b-customer-a` | 59611 / 59612 | `http://localhost:3201` | `rhino`, over a **synthetic** `public.product_codes` (`tests/standalone/fixtures/rhino-product-codes.sql`) |
| `customer-b` | `rhino-stock-1b-customer-b` | 59621 / 59622 | `http://localhost:3202` | `standalone` |

Each has its own Supabase project, Docker volume and ES256 JWT signing key
(`signing_keys.json`, generated at first start, git-ignored). They do not share anything with
`tests/stack` (the Rhino replay, 5942x) or any other project.

| npm script | env.sh command | What |
|---|---|---|
| `npm run db:start [-- customer-a]` | `start` | Starts the stack (generates its key once) |
| `npm run db:provision` | `provision` | Installs Access (its install plan, one transaction per file with its ledger row, as Access's provisioner does) unless present, then Stock. Re-runnable |
| `npm run db:rebuild` | `rebuild` | **Destructive (local only):** empty project → provision → `verify --expect-empty` |
| `npm run db:seed:test` | `seed` | Optional test fixture: users `<role>@example.test` (+ `norole`), products, areas A/B, racks, one count |
| `npm run db:stop` | `stop` | Stops that stack only |
| `npm run test:standalone:db` | `test-db` | Rebuild + fixture + every DB suite + concurrency + security |
| `npm run test:standalone:api` | `test-api` | Rebuild + fixture + the API suite against this environment (app on :3100) |
| `npm run test:standalone:e2e` | `test-e2e` | Rebuild + fixture + the browser suite against this environment |
| `npm run test:prereq` | `prereq` | Refusal cases, then a real install |
| `npm run test:security` | `security` | Stock security invariants |
| `npm run test:equivalence` | — | Rhino replay vs module install, drift, two-rebuild determinism |
| `npm run test:integration` | — | Two-customer isolation (`tests/standalone/isolation/run.sh`) |

A clean installation contains no users, products, inventory, areas, racks, labels or movements
(`verify --expect-empty`, run by every rebuild). Test data comes only from the explicit fixture.

## Determinism and idempotency

- Two rebuilds give the same whole-database catalog (Access + Stock + ledgers, 458 facts, same sha256).
- `install` on an installed database changes nothing (same catalog hash; 8 permissions, 26 grants).
- Access is read from the rhino-access working tree; its commit, the number of uncommitted files and
  the sha256 of each install-plan file are written to `tests/standalone/.state/<env>.access`.

## Production (Phase 1C)

Not done in Phase 1B. The order for a hosted customer project: create the project and Auth settings
(Access's doc) → Access plan with its ledger → `stock-db.sh`-equivalent steps as the database owner,
in the same order and transactions → `access_set_app_url('stock', …)` if not given at install →
first administrator (Access) → `checks/security.sql`. The local-only URL guard is deliberate; the
Phase 1C provisioner replaces it with its own target validation.

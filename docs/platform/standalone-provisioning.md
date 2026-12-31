# Standalone provisioning (Path A)

How to install Stock on a new customer's database, and the disposable local environments used to
prove it. Nothing here touches the Rhino project: every command refuses a database that is not on
`127.0.0.1`/`localhost`.

## Requirements

Docker, Supabase CLI (tested with 3.0.0), `psql`, Node (for `module.json`), a checkout of
**rhino-access** next to this repository (or `ACCESS_REPO=/path`), at a revision that publishes
`provisioningLedger` in `supabase/module.json` (`f1372c2` or later; see
[access integration](access-integration.md#where-its-definition-comes-from)). Rhino Code is not needed.

## Installer: `scripts/stock-db.sh`

```bash
DB_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres \
STOCK_PRODUCT_SOURCE=standalone \           # or rhino; no default
STOCK_APP_URL=https://stock.customer.example \   # optional: launcher URL
bash scripts/stock-db.sh install
```

| Command | Effect |
|---|---|
| `plan` | Prints the install order (no connection; output unchanged since 1.0.0, the Phase 1C adapter compares it) |
| `check` | Access contract check (read-only) |
| `install` | Fresh database: one transaction = settings → `checks/access-contract.sql` → `baseline/stock.sql` → `products/<source>.sql` → `register.sql` → ledger records → `checks/verify.sql`. Then each migration after the cut-off in its own transaction. Installed database: **first** the history (`verify.sql`, scope `history`) and this checkout's files (below); any problem stops it with nothing changed. Then a registration refresh if `register.sql` changed, the app URL if `STOCK_APP_URL` differs, pending migrations, and a final full verification |
| `status` | State, both ledgers, registration, permissions, and an integrity summary (read-only) |
| `verify [--expect-empty] [--database-only]` | Read-only. The database (`checks/verify.sql`) and this checkout's files against the recorded checksums; reports pending migrations and a pending registration refresh. `--database-only` skips the files; `--expect-empty` also requires no users, products or inventory |
| `security` | Security invariants (read-only) |
| `catalog [stock\|all]` | Catalog fingerprint (read-only) |
| `drift` | Compares the live Stock catalog with `supabase/module/expected/catalog-<source>.txt` (read-only) |

Read-only commands run in `BEGIN READ ONLY` sessions with `default_transaction_read_only=on`: a
check that tried to write would fail (tested: case 34 of `npm run test:integrity`).

Refusals (nothing is changed):

| Situation | Message |
|---|---|
| Non-local `DB_URL` | `refusing …: Phase 1B installs only into a local disposable database` |
| `STOCK_PRODUCT_SOURCE` missing/invalid | `set STOCK_PRODUCT_SOURCE to standalone or rhino (there is no default)` |
| No Access, or Access without the registry migration | `Stock cannot be installed: Access prerequisites are missing or incompatible` + list + hint `20261221000000` |
| `rhino` without `public.product_codes` (or wrong columns) | adapter guard, 55000, hint to use `standalone` |
| Stock tables without the module ledger (the Rhino database) | `looks like the existing Rhino database … Never apply the standalone baseline to it` |
| Re-run with another product source | `product source: installed with product source '…'; refusing '…' (switching sources is not supported)` |
| Missing, extra, duplicated or conflicting ledger records, or a wrong kind or name | `verify.sql` problem list (below), then `the installation's history is inconsistent … Nothing was changed` |
| Changed baseline, product-source or applied migration file | `<component>: <file> differs from the file installed here (installed …, checkout …)` |
| Missing product-source or applied migration file | `… is missing from this checkout` / `the ledger has …, which is not in supabase/migrations` |
| Two later migration files with one version | `migration <v>: duplicate migration version (a.sql and b.sql)` |
| A later migration not applied behind an applied one | `migration <v>: not applied here, but the later migration <w> is: the history is out of order` |
| Stock rows in the shared ledger of a database without Stock | `private.platform_migrations already has N Stock record(s), but Stock is not installed here` |

A failed install leaves no Stock object behind (single transaction; tested by `npm run test:prereq`
and case 32 of `npm run test:integrity`).

## Migration history and verification

Stock keeps its own ledger (`private.stock_module_state`, `private.stock_schema_migrations`) and,
when Access's provisioner created it, mirrors every record in `private.platform_migrations`
(`module = 'stock'`), written in the same transaction as the file it records.

### Required records

| Component | `version` | `kind` | private `name` | shared `name` |
|---|---|---|---|---|
| Baseline | `20261220000001` | `baseline` | `supabase/module/baseline/stock.sql` | `stock.sql` |
| Product source | `product-source` | `product_source` | `supabase/module/products/<source>.sql` | `<source>.sql` |
| Registration | `registration` | `registration` | `supabase/module/register.sql` | `register.sql` |
| Later migration | its 14-digit version | `migration` | `supabase/migrations/<version>_<name>.sql` | `<version>_<name>.sql` |

Exactly one baseline, product-source and registration record; one record per applied later
migration; nothing else. The shared name is the private name without its directory (the shared
ledger has no kind). Checksums are the lowercase hex SHA-256 of the file's bytes.

### Reconciliation (both directions)

When `private.platform_migrations` exists, the Stock rows there and Stock's own records must hold
exactly the same versions, with the same checksums and the expected names. `verify.sql` reports, by
version: records only in Stock's ledger, records only in the shared ledger, checksum conflicts and
name conflicts; a required record missing from both is reported as missing. Without the shared
ledger (an Access installation made with `emit-install.sh`, which the contract allows), Stock's own
ledger is checked alone. Rows of other modules are never read for these checks and never changed.

### Who checks what

| Check | `checks/verify.sql` (database only) | `stock-db.sh verify` (adds the files) |
|---|---|---|
| Installation record (version, baseline, Access contract present) | ✓ | ✓, and equal to `module.json` |
| Required records, kinds, names; migration record versions and names; checksum form | ✓ | ✓ |
| Both ledgers agree (versions both ways, checksums, names) | ✓ | ✓ |
| Installed product interface = recorded source | ✓ | ✓ |
| Objects and permissions of this release | scope `all` | ✓ when nothing is pending |
| Baseline, installed product source, applied migrations = recorded checksums | — | ✓ |
| Applied migration files present; later files named, unique, in order, one `BEGIN;`/`COMMIT;` | — | ✓ |
| Pending migrations, pending registration refresh | — | reported (not errors) |

`verify.sql` takes `stock.verify.scope`: `all` (default) or `history` (installation record, adapter,
both ledgers: valid at any point). `stock-db.sh` uses `history` before changing an installed
database and whenever something is pending (a newer `verify.sql` lists objects and permissions its
pending steps have yet to add), and `all` after the last step.

### Immutable files and the registration refresh

The baseline, the installed product source and every applied migration never change after they
were applied: a different checksum stops `verify` and `install`. A change that leaves the SQL's
behaviour identical (a comment) is still a change. The recorded checksum is never rewritten to make
a check pass, and the product source is never switched.

`register.sql` is the one exception. When its checksum differs, `install` refreshes the
registration in one transaction: `access-contract.sql`, `register.sql` (create-only: it adds new
permissions with their default grants and never restores a removed grant, touches user overrides
or other applications), then updates the registration checksum in both ledgers **only where they
still hold the previous checksum**, then `verify.sql`. A missing or conflicting registration record
is never re-created by a reinstall: the pre-change check refuses. With `register.sql` unchanged, a
reinstall runs no registration transaction (except to set a different `STOCK_APP_URL`) and changes
nothing at all (case 26).

### Pending and corrupted

A later migration file without a record is **pending** only when it is newer than every applied
one; `install` applies pending files oldest first, each in its own transaction with both records,
and a failure rolls back that file and its records (earlier ones stay; fix the file and re-run).
A missing record for an applied migration is corruption: one ledger still has it (reported by the
database check), or the file sits behind an applied one (reported as out of order).

## Recovery

`install` never repairs a history and never rewrites a recorded checksum. When `verify` or `install`
reports a problem, nothing was changed. Then:

| Problem | Safe recovery |
|---|---|
| A baseline, product-source or applied migration **file** differs or is missing | Use the checkout that installed it: `git restore`/`git checkout <revision> -- <file>` until `verify` passes. A real change goes into a new migration |
| Ledger has a migration the checkout lacks | The checkout is older than the database: use one at or after the revision that applied it |
| Duplicate or out-of-order **unapplied** files | Renumber the unapplied file after the newest applied version (it has not run here) |
| A later migration failed | It rolled back with its records; fix that file (it was never applied) and run `install` again |
| The first install failed | Nothing was left; fix the cause and run `install` again |
| **Ledger** records missing, extra or conflicting | Stop. Do not reinstall. Back up both ledgers (`pg_dump -t private.stock_schema_migrations -t private.stock_module_state -t private.platform_migrations`). Establish what actually ran with `stock-db.sh drift`, `catalog`, the other ledger and the files' checksums. Only when the evidence agrees (e.g. a shared mirror is missing while the private record, the file and the catalog agree), a reviewed one-transaction fix written by an operator restores exactly that record, then `verify`. Example for a missing mirror: `INSERT INTO private.platform_migrations (module, version, name, checksum) SELECT 'stock', version, regexp_replace(name, '^.*/', ''), sha256 FROM private.stock_schema_migrations WHERE version = '<v>';`. Never delete or edit another module's rows |
| Conflicting evidence (checksums disagree, unknown records, wrong product source) | Treat the installation as untrusted: keep it read-only, export the customer's data, and rebuild a fresh installation; never edit `stock_module_state.product_source` |

`stock-db.sh` has no repair command on purpose.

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
| `npm run db:provision` | `provision` | Checks Access's published contract; installs Access unless present (shared ledger, then its install plan, one transaction per file with its ledger row, as Access's provisioner does); verifies Access and its records; then installs Stock and verifies the shared ledger. Re-runnable |
| `npm run db:rebuild` | `rebuild` | **Destructive (local only):** empty project → provision → `verify --expect-empty` |
| `npm run db:seed:test` | `seed` | Optional test fixture: users `<role>@example.test` (+ `norole`), products, areas A/B, racks, one count |
| `npm run db:stop` | `stop` | Stops that stack only |
| `npm run test:standalone:db` | `test-db` | Rebuild + fixture + every DB suite + concurrency + security; standalone also the scheduled clean-up of previews (`tests/standalone/preview-cleanup.sh`, about 10 s); the operator's check before activation (`tests/standalone/activation.sh`) |
| `npm run test:standalone:api` | `test-api` | Rebuild + fixture + the API suite against this environment (app on :3100) |
| `npm run test:standalone:e2e` | `test-e2e` | Rebuild + fixture + the browser suite against this environment |
| `npm run test:prereq` | `prereq` | Refusal cases, then a real install |
| `npm run test:security` | `security` | Stock security invariants |
| `npm run test:equivalence` | — | Rhino replay vs module install, drift, two-rebuild determinism |
| `npm run test:integration` | — | Two-customer isolation (`tests/standalone/isolation/run.sh`) |
| `npm run test:integrity [-- customer-a\|customer-b]` | — | 35 migration-integrity cases (`tests/standalone/integrity.sh`); default both customers. `-- --against <rev>` tests an older installer |
| `npm run test:access-ledger [-- customer-a\|customer-b]` | — | 17 cases for the shared ledger's contract with Access (`tests/standalone/access-ledger.sh`), on temporary copies of Access; default both customers. `-- --against <rev>` tests an older `env.sh` |
| `npm run test:later-migrations` | — | A synthetic later migration: applied once, refused when edited, removed or malformed |
| `npm run test:product-upgrade [-- customer-a\|customer-b]` | — | An installation of the Phase 2 release takes `20261227000001` and `20261228000001`: each failing once, resume, repeat, both ledgers, customized grants, imports and reviews in use (`tests/standalone/product-upgrade.sh`); default both customers. Needs the repository's history |
| `npm run test:view-upgrade [-- customer-a\|customer-b]` | — | An installation of the Phase 3 release, in use, takes `20261228000002`: what a denied person read before, a failure that leaves nothing, the retry, both ledgers, grants and denials, a repeat (`tests/standalone/view-upgrade.sh`); default both customers. Needs the repository's history |

### After installing: is it ready?

`supabase/module/checks/activation.sql` compares the installation with what the operator says it should be:
[Activation readiness](../deployment/activation-readiness.md). With standalone products it says `STOP` until the scheduled task below has
succeeded in the last 20 minutes.

### After installing: one scheduled task (standalone only)

`supabase/module/maintenance/preview-cleanup.sql` schedules the deletion of expired import reviews every 10 minutes.
The operator runs it once, as the database owner, after `verify`. The installer does not, because it enables the
extension `pg_cron`. Without it everything works, and expired reviews stay stored until somebody reviews another file; but a new
installation is not activated before its first run succeeds, at most 10 minutes after scheduling it.
Trigger, permissions, checks and recovery: [Phase 3 fixes, "Cleanup"](phase-3-fixes-handoff.md#5-cleanup).

### The shared ledger in these environments

Every command that installs (`provision`, `rebuild`, `load`, `prereq`, `test-db`, `test-api`,
`test-e2e`, and the suites that use them) installs Access **with** the shared ledger or fails:

| Message | Meaning and what to do |
|---|---|
| `[access-contract] Access does not publish provisioningLedger …` | The rhino-access checkout is older than the contract (`3f107aa` or before): use a newer one |
| `[access-contract] unsupported provisioningLedger version …`, `… table is …`, `unsafe path …`, `ledger SQL is missing / empty …`, `… must create exactly the table …` | The published contract is not one Stock knows. Nothing was changed. Fix it in rhino-access; never copy the SQL here |
| `Access's shared ledger could not be initialized` | The SQL failed; it was rolled back and nothing was installed |
| `Access's records in the shared ledger are not its install plan` | Access's files changed since this database was installed, or its history was altered: rebuild this disposable database |
| `this Access installation has no shared ledger` | It was made with `ACCESS_LEDGER=off`: say so again, or rebuild |

`ACCESS_LEDGER=off npm run db:rebuild` is the one, explicit way to an installation without the shared
ledger. See [access integration](access-integration.md#without-the-ledger-on-purpose-or-not-at-all).

The Rhino replay suites (`test:db`, `test:api`, `test:e2e`, `test:equivalence`, `test:pathb-undo`)
use `tests/stack`, or with `STOCK_STACK_DIR=tests/standalone/legacy` the same replay in a separate
disposable project (`rhino-stock-1b-legacy`, ports 5963x).

A clean installation contains no users, products, inventory, areas, racks, labels or movements
(`verify --expect-empty`, run by every rebuild). Test data comes only from the explicit fixture.

## Determinism and idempotency

- Two rebuilds give the same whole-database catalog (Access + Stock + ledgers, 522 facts for B, same sha256).
- `install` on an installed database changes nothing: same catalog, same ledger rows and
  timestamps, same Access rows (case 26 of `npm run test:integrity`). Fresh totals: 9 permissions and
  28 grants (standalone), 8 and 26 (rhino); see [registration](module-registration.md).
- Access is read from the rhino-access working tree; its commit, the number of uncommitted files, the
  ledger contract (version, file, sha256) and the sha256 of each install-plan file are written to
  `tests/standalone/.state/<env>.access`.

## Production (Phase 1C)

Not done in Phase 1B. The order for a hosted customer project: create the project and Auth settings
(Access's doc) → Access plan with its ledger → `stock-db.sh`-equivalent steps as the database owner,
in the same order and transactions → `access_set_app_url('stock', …)` if not given at install →
first administrator (Access) → `checks/security.sql`. The local-only URL guard is deliberate; the
Phase 1C provisioner replaces it with its own target validation.

# Phase 1C hand-off: Stock's module interface

What a platform provisioner (brilliant-platform-database) needs to install, upgrade and check Stock
without knowing Stock's internals, after the Phase 1B remediation of 2026-12-20 (migration history
and source-file integrity). Everything here is also in `supabase/module/module.json` (read it, don't
hard-code it) and implemented by `scripts/stock-db.sh`. Section numbers follow the hand-off request.

## 1. Module version and baseline cut-off

| | |
|---|---|
| Module id | `stock` |
| Module version | `1.0.0`, **unchanged**: the database schema did not change. Installations made before the remediation stay valid |
| Baseline | `supabase/module/baseline/stock.sql`, cut-off `20261220000001`, **unchanged** (byte-identical) |
| Later migrations | none yet in `supabase/migrations/` after the cut-off |
| `stock-db.sh plan` output | **unchanged**, byte for byte (the platform's `checkStockPlan` keeps matching) |
| `module.json` | every existing key unchanged; one key added: `integrity` (rules below) |

## 2. Access dependency

`requires.modules.access`: Access baseline `20261220002000`, minimum migration `20261221000000`
(registration API), contract `access-authorization-v1+registry-v1`, checked by
`checks/access-contract.sql` (8 function signatures, six roles). Tested with rhino-access `3f107aa`
and `f1372c2`, which publishes the ledger contract (the two installed SQL files are the
same). Access's provisioning ledger `private.platform_migrations` is **optional for Stock's
installer**: when it exists Stock mirrors every record there; when it does not, Stock's own ledger is
complete on its own. Its definition is Access's, published in its manifest (§11).

## 3. Installation sequence

Fresh database (Access installed, Stock absent), one transaction:

1. `SELECT set_config('stock.install.product_source', <source>, true), set_config('stock.install.app_url', <url or ''>, true)`
   (and, only if later migrations follow in this run: `set_config('stock.verify.scope', 'history', true)`, see §8)
2. `checks/access-contract.sql`
3. `baseline/stock.sql`
4. `products/<source>.sql` (`standalone` or `rhino`)
5. `register.sql`
6. ledger writes (§4)
7. `checks/verify.sql`

Then each later migration, oldest first, one transaction each: the file's body without its own
`BEGIN;`/`COMMIT;`, its two ledger records (§4), `UPDATE private.stock_module_state SET updated_at = now()`.

Preconditions the installer checks before the first change (a provisioner must too):
- no `private.stock_module_state`, no `private.stock_schema_migrations`, no Stock tables;
- no `module = 'stock'` row in `private.platform_migrations`;
- the later migration files are valid (§6).

Installed database, before any change: `checks/verify.sql` with `stock.verify.scope = 'history'`
(read-only) **and** the source checks of §6; any problem stops the run with nothing changed. Then:
registration refresh if `register.sql` changed (§7); then pending migrations; then `verify.sql`
with scope `all`.

## 4. Ledger writes

Every Stock file applied writes **two** records in the same transaction as the file (the second
only when `private.platform_migrations` exists):

```sql
INSERT INTO private.stock_schema_migrations (version, kind, name, sha256) VALUES (<version>, <kind>, <name>, <sha256>);
INSERT INTO private.platform_migrations (module, version, name, checksum) VALUES ('stock', <version>, <shared name>, <sha256>);
```

Plain `INSERT`s: an existing record is a conflict, never something to overwrite. The installation
record is written once, in the first transaction:

```sql
INSERT INTO private.stock_module_state (module, version, baseline, product_source, access_contract)
VALUES ('stock', '1.0.0', '20261220000001', <source>, current_setting('stock.install.access_contract')::jsonb);
```

Rows of other modules (`module <> 'stock'`) are never read for Stock's checks and never changed.

## 5. Record identifiers and file names

| Component | `version` | `kind` | private `name` | shared `name` | Changes after install |
|---|---|---|---|---|---|
| Baseline | `20261220000001` (= `baseline.cutoff`) | `baseline` | `supabase/module/baseline/stock.sql` | `stock.sql` | never |
| Product source | `product-source` | `product_source` | `supabase/module/products/<source>.sql` | `<source>.sql` | never (and the source is never switched) |
| Registration | `registration` | `registration` | `supabase/module/register.sql` | `register.sql` | checksum only, by a refresh (§7) |
| Later migration | its 14-digit version, > cut-off | `migration` | `supabase/migrations/<version>_<name>.sql` | `<version>_<name>.sql` | never |

The shared ledger has no `kind`; its `name` is the private name without its directory. A valid
installation has exactly one baseline, product-source and registration record, one record per
applied later migration, and nothing else, in both ledgers.

## 6. Checksums and comparisons

- Checksum: lowercase hex SHA-256 of the file's bytes as stored in the checkout (`shasum -a 256`,
  Node `createHash('sha256')` on the raw file). Never normalized.
- **Database checks** (`checks/verify.sql`, no files needed, read-only):
  - the installation record: version `x.y.z`, a 14-digit baseline, an Access contract;
  - each required record present once, with its kind and private name (product-source name from
    the recorded `product_source`);
  - every other record a migration: 14 digits, after the baseline, named after its version;
  - every checksum 64 lowercase hex characters;
  - when `private.platform_migrations` exists, the Stock rows there have exactly the same versions
    (both directions), the same checksums, and the expected names;
  - the installed product interface is the recorded source's (`private.stock_product` reads
    `public.stock_products` or `public.product_codes`; no `stock_products` in a `rhino` installation);
  - with scope `all`: this release's objects, the `stock` application and exactly its permissions.
- **Source checks** (`stock-db.sh verify`, needs the checkout, read-only):
  - installed module version, baseline and Access contract equal the manifest's;
  - the baseline file, the **installed** product-source file (`productSources[<recorded source>]`)
    and every applied migration file exist and hash to the recorded checksum;
  - every applied migration record has its file, with the recorded name;
  - later migration files are named `<14 digits>_<name>.sql`, one per version, with one
    `BEGIN;` and one `COMMIT;`, and none unapplied behind an applied one ("out of order");
  - a `register.sql` that hashes differently is a **pending registration refresh**, not an error.
- Pending = later migration files with no record, all newer than the newest applied one. A missing
  record for an applied file is corruption, never "pending": the database check (one ledger only)
  or the order check (both ledgers) catches it.

## 7. Registration refresh

The only record whose checksum may change. When `sha256(register.sql)` differs from the recorded
registration checksum, after the pre-change checks of §3 pass, one transaction:

1. `set_config('stock.install.app_url', …)` and the verify scope (§8);
2. `checks/access-contract.sql`, `register.sql` (create-only: adds missing permissions with their
   default grants; never restores a grant an administrator removed, never touches user overrides,
   other applications, or an existing application row except an explicitly given URL);
3. `UPDATE private.stock_schema_migrations SET sha256 = <new>, applied_at = now() WHERE version = 'registration' AND kind = 'registration' AND name = 'supabase/module/register.sql' AND sha256 = <previous>` — exactly one row, else fail;
4. the same on `private.platform_migrations` (`module = 'stock' AND version = 'registration' AND name = 'register.sql' AND checksum = <previous>`) when it exists — exactly one row, else fail;
5. `UPDATE private.stock_module_state SET updated_at = now()`;
6. `checks/verify.sql`.

A missing or conflicting registration record is never re-created or overwritten by a refresh or a
reinstall: the pre-change check refuses. When `register.sql` is unchanged, a reinstall runs no
registration transaction at all, except to set a `STOCK_APP_URL` that differs from the stored one
(no ledger change).

## 8. Verification requirements

| When | What | Scope |
|---|---|---|
| Inside the first install transaction | `checks/verify.sql` | `all`; `history` if later migrations follow in the same run |
| Before changing an installed database | `checks/verify.sql` read-only + the source checks of §6 | `history` |
| Inside a registration refresh | `checks/verify.sql` | `all`; `history` if migrations are pending |
| After the last step | `checks/verify.sql` read-only + source checks; `checks/security.sql`; drift against `expected/catalog-<source>.txt` | `all` |

Why the scope: a newer `verify.sql` lists the objects and permissions of its release, which an
installation acquires only once its pending steps ran. Scope `history` (the installation record,
the installed adapter, both ledgers) is valid at any point; `all` (the default, and what a run
without the setting gets) is the final check. Every verification is read-only: `stock-db.sh` runs it
in `BEGIN READ ONLY` sessions with `default_transaction_read_only=on`.

## 9. Changed files and fingerprints

Files the platform reads that changed in the remediation (SHA-256, full; Stock base commit `96251d0`):

| File | Before (`96251d0`) | After the remediation (`c347c1c`, pinned by the platform since `ed79546`) |
|---|---|---|
| `scripts/stock-db.sh` | `53aa73e7790466b88de0b0e36405c7f11939f932f7d295d4157f40a97ef68acb` | `d007f2223e4f38a03935b6a039bee943184b1ba8ca512ddd31ab26c1831d926f` |
| `supabase/module/checks/verify.sql` | `5db72e7906f537beae56e9b19800cbb830b1fdaefaaf6d5e1c8c1f6035d5ea3c` | `4b920b65112ccd7b5b2c8ccbe7cf690b2e5a6055b89e0ecbe4233969fbec6b5b` |
| `supabase/module/module.json` | `9da756a99ebb06447053543116ccf81ca9906db0291d684893fb4c5550d84e16` | `e9aedd281484627c66a1aae3b49052cab3e5193bcce0a1757bf59a90f290bf82` |

Unchanged, for reference:

| File | SHA-256 |
|---|---|
| `supabase/module/baseline/stock.sql` | `ff188cefef270f8ea056c62c42b337627c550ecdab0b589a13cc0c8e7a0fbb56` |
| `supabase/module/products/standalone.sql` | `b5a8a20df3d34b75dd27e89fdce6569a0fb056ad9b531126e05a14a85a7619ba` |
| `supabase/module/products/rhino.sql` | `05303aa6666bc498704d198b52cc42d2a9f1e64392caee7c35e8cbf8d2b40989` |
| `supabase/module/register.sql` | `c3caa5f6fe3a41ec8d48d58c8770b03315a9ccf1229cd75b33688c2e9bffc80c` |
| `supabase/module/checks/access-contract.sql` | `5d9b233b3c2e0394d7b39b94a381c75e0a5d4fbe4353d4d2cd42d71621d7dac2` |

Every other file in the platform's Stock input list is byte-identical to `96251d0`, including
`baseline/stock.sql`, `register.sql`, both product sources, `checks/access-contract.sql`,
`checks/security.sql`, `checks/catalog.sql`, both expected catalogs and the test suites it pins.

## 10. Required Phase 1C adapter and lock updates

Done in the platform repository, by its owner (nothing there was edited from Stock). **Status: done at
platform `ed79546`** (2026-12-20), which pins Stock `c347c1c`; kept here as the requirements:

1. **Repin** `development.lock.json` (and the release lock when one is cut) to the new checksums of
   `scripts/stock-db.sh`, `supabase/module/checks/verify.sql` and `supabase/module/module.json` (§9),
   after reviewing their diff. The pins of all other Stock inputs stay valid.
2. **Adapter contract checks stay valid**: `checkStockContract` (ledger strings, install order,
   `then`) and `checkStockPlan` (plan text) match unchanged values. The new `module.json → integrity`
   key can be checked as well; nothing requires it. Checked on 2026-12-20 by importing the platform's
   own `checkStockContract`, `checkStockPlan` and `transactionBody` (fragment rules, applied to the new
   `verify.sql`) from its working tree, read-only: all accept the new files.
3. **Pre-change checks for installed databases**: before a registration refresh or later migrations,
   run `verify.sql` read-only with `SET LOCAL stock.verify.scope = 'history'` (as
   `set_config('stock.verify.scope', 'history', true)`) and the source checks of §6 against the
   pinned files; refuse on any problem. The platform's own `readHistory` already rejects one-sided
   and conflicting records; keep both.
4. **Scope inside transactions**: when later Stock migrations exist and follow the first install
   transaction or a refresh in the same run, set `stock.verify.scope = 'history'` before the
   embedded `verify.sql`, and run `verify.sql` with scope `all` after the last step. With today's
   inputs (no later migration) the current behaviour (no setting = `all`) is correct.
5. **Registration refresh**: `refreshRegistration` already matches §7 (guarded updates of both
   records, verify in the same transaction). When `register.sql` is unchanged, do not run a refresh.
6. **Shared ledger**: keep writing both records in every transaction (§4) and keep rejecting unknown
   modules in the platform's own inspector; Stock itself ignores other modules' rows.
7. **Existing platform-created databases** made before the platform wrote Stock's shared rows lack
   them: `verify.sql` now reports `Only in private.stock_schema_migrations …` for each. Do not
   backfill automatically; follow "Recovery" in `standalone-provisioning.md` after review.
8. Then run, from a clean platform checkout, its `npm run test:all` and `npm run test:clean:live`
   against Stock at the reviewed revision.

## 11. Access's published ledger contract

Access publishes the definition of `private.platform_migrations` in `supabase/module.json`:
`provisioningLedger` = `{ "version": 1, "file": "provisioning/platform-migrations.sql",
"table": "private.platform_migrations" }`, `file` relative to the manifest's directory. The rules are in
rhino-access, `docs/platform/phase-1c-handoff.md`. Its shell scripts no longer contain the SQL, so
nothing may read it from there.

**Stock's side.** Only the test harness installs Access, so only the harness changed:
`tests/standalone/access-contract.mjs` reads and checks the contract, `tests/standalone/env.sh` runs
the published SQL, verifies Access's records against its install plan before Stock, and the shared
ledger after ([access integration](access-integration.md#where-its-definition-comes-from)). Without a
usable contract it refuses; `ACCESS_LEDGER=off` is the only way to an installation without the shared
ledger, and `scripts/stock-db.sh` keeps accepting such databases. Tests: `npm run test:access-ledger`.

**Files the platform pins.** None changed for this: every one of the 27 Stock files in the platform's
input list is byte-identical to Stock `c347c1c`. The module manifest, baseline, product sources,
registration, checks, installer and `stock-db.sh plan` output are untouched, so its Stock pins and
fingerprint stay valid.

**The platform.** No adapter change is needed for this. Since `ed79546` it reads the same contract
(`src/registry.ts`, `src/migrations.ts`) and pins the ledger file; `6d8042a` and earlier extracted the
SQL from `access-db.sh` and fail with `Access ledger contract changed`. Checked on 2026-12-20 in a scratch
copy of `ed79546`, against this Stock working tree and Access's: no pinned file differs (27 Stock, 8
Access), 81 of 81 unit tests pass and the three profiles validate. Its live suites were not run from
here; its own report records them as passing on Stock `c347c1c`.

**Access's revision.** Access merged the contract as `f1372c2` (PR #25) on 2026-12-20. The platform's
lock at `ed79546` still names `3f107aa` plus two uncommitted files; their checksums match `f1372c2`, and
its owner updates the revision. Stock pins no Access revision: it needs only a checkout that publishes
the contract (`f1372c2` or later).

## Status detection

`stock-db.sh status` (read-only): `none` · `installed:<version>:<source>` · `rhino-managed` (Stock
tables without the module ledger: the Rhino database, hands off) · `broken` (ledger tables without
an installation record). For an installation it also prints both ledgers and an integrity summary:
`database check (<scope>): ok|FAILED`, `source files: ok|N problem(s)`, pending migrations and a
pending registration refresh.

## Failure recovery

Every unit is one transaction: a failure leaves the database as it was before that unit (fresh
install: nothing; refresh: nothing; migration N: migrations before N stay, N and its two records
roll back). Corrupted history is never repaired by the installer; see "Recovery" in
`docs/platform/standalone-provisioning.md`.

## What Phase 1C must still provide

1. A target validator for hosted projects (Stock's installer accepts only local URLs on purpose).
2. A shared security check across modules: Access's `tests/security.sql` rejects views it has not
   reviewed (Stock's five `security_invoker` views); Stock's check reports other modules' private
   tables without RLS (Access's `private.platform_migrations`, `private.pending_user_removals`).
3. Product loading for standalone customers (no importer in 1B): today `private.stock_put_product`
   as the owner.
4. Per-customer app configuration (Supabase URL/key are env; QR domain and cookie domain are Phase 2).
5. Running Stock's later migrations on Rhino production remains manual (Path B), outside the provisioner.

# Phase 3A verification: Stock database and product permissions

State on 2026-12-27, in the working tree on `main` `7279eea`, **uncommitted**. The author ran everything
below on this computer, on disposable local Supabase projects with synthetic data. No hosted
database, production setting, mail, printed label, deployment, publication, commit, push, pull request
or merge. This report does not approve a release; the open decisions are in §8.

Contract for 3B and 3C, and the Platform's list of files and checksums:
[`docs/platform/phase-3a-handoff.md`](docs/platform/phase-3a-handoff.md).

**Later, on 2026-12-28:** both Phase 3 migrations were applied in Rhino production at the owner's request, and 3A, 3B, 3C and
the fixes were merged in one pull request (`docs/platform/phase-3-fixes-handoff.md`). This report keeps the state of its date.

## 1. Results

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Behaviour established before the change | PASS | `tests/standalone/db/product_paths.sql` passed on Phase 2 and passes now; complete baseline run (§3) |
| 2 | Forward-only migration, one transaction; frozen files untouched; fresh, upgrade and replay | PASS | `20261227000001_stock_product_admin.sql`; baseline, adapters, `register.sql`, installer and earlier migrations have no diff; §4 |
| 3 | Permission through Access's API; 8/26 on rhino, 9/28 on fresh standalone; removed grants never restored; both ledgers | PASS | `registration.sql`, `product-upgrade.sh`, integrity 35/35 and access-ledger 17/17 on each customer |
| 4 | Seven narrow functions; existing search unchanged; no leak | PASS | `product_admin.sql`, `product_admin_refused.sql`, `security.sql` §8b |
| 5 | Request ids, versions, preview bound to rows, person, installation and state; whole batch or nothing | PASS | `product_admin.sql`, `product-concurrency.sh` (11 races), `product-rpc.test.ts` |
| 6 | Attributable record, restricted; shared limits; identical data writes nothing | PASS | `product_admin.sql`; limits come from one function |
| 7 | Catalog differences reviewed one by one | PASS | §5 |
| 8 | Works with the Platform's engine | PASS in a throwaway clone; its lock and some tests must change | §6 |

## 2. Environment

| Component | Version or revision |
|---|---|
| Stock | `7279eea` plus this change |
| Access / Rhino Code / Platform (read only) | `9a96531` / `27254d7` / `627754a` |
| Node.js / Supabase CLI / psql / Docker | 26.8.1 / 3.0.0 / 18.6 / 29.7.1; PostgreSQL 17 |

The suites ran in two disposable copies of this tree, without `.env*` files, on three projects of their
own (`rhino-stock-test-p3a`, `rhino-stock-1b-p3a-customer-a`, `-b`), because this checkout's own stacks
were already running. Only ports and project names differ from the tree (three scripts, compared at the
end). The three projects were stopped and removed; no other container was touched.

## 3. Suites

"Before" is the unmodified Phase 2 state, the same day, on the same projects. "After" is this change. Two
runs came before the last edits of files that they do not use: `test:integrity` and the replay's `test:api`
before `tests/standalone/access-ledger.sh` was corrected, and also, for the replay and customer B, before
`expected/catalog-rhino.txt` was regenerated. Everything else ran on the final files.

| Command | Before | After |
|---|---|---|
| `npm test` | pass | 129 passed, 0 failed, 0 skipped |
| `npx tsc --noEmit`, `npm run lint` | not run | clean |
| `npm run test:db` | pass | pass, with the new refusal suite |
| `npm run test:standalone:db -- customer-a` | 9 suites | 10 suites, concurrency and security |
| `npm run test:standalone:db -- customer-b` | 9 suites | 11 suites, concurrency, 11 product races, 4 HTTP tests, security |
| `npm run test:security -- customer-a`, `-- customer-b` | b: pass | pass, pass |
| `npm run test:equivalence` | pass | 3 of 3 |
| `npm run test:pathb-undo` | 1 undo | 2 undos |
| `npm run test:later-migrations` | pass | pass |
| `npm run test:integrity` (each customer) | 35 of 35, twice | 35 of 35, twice |
| `npm run test:access-ledger` (each customer) | 17 of 17, twice | 17 of 17, twice |
| `npm run test:product-upgrade` (new) | — | a: 4 of 4, b: 5 of 5 |
| `npm run test:prereq` | not run | 4 of 4 |
| `npm run test:api` (replay) | not run | 49 passed, 1 skipped (a host check that Rhino's mode does not have) |
| `npm run test:standalone:api -- customer-a`, `-- customer-b` | not run | 50 passed, 50 passed |
| `npm run test:integration` | not run | 10 + 6 tests and 4 browser tests passed |

**Not run:** `test:e2e`, `test:standalone:e2e`, `test:builds`, `test:target`. No file under `src/` changed.
No command was blocked.

## 4. What the new tests prove

- **Who.** With real database identities: super admin by role, admin denied individually, super admin denied
  individually, viewer with an individual grant, person without a role but with a grant, editor, viewer,
  person without a role, `anon`, `service_role`. Over HTTP, with real sign-ins: super admin, viewer and
  signed out. Tables and private functions stay closed to managers too. The grant gives no inventory
  rights.
- **Where.** On the Rhino replay (no module record, no `stock_products`, no registry API) and on a module
  with the rhino source, every function refuses administrators and the capabilities say `unsupported`. A
  record that does not match its objects says `inconsistent` and refuses.
- **Values.** Case variants, leading zeros, trimming, limits at their edge, barcode conflicts named exactly,
  malformed rows with every error, duplicates in a batch, barcodes exchanged within a batch, metadata
  kept.
- **Two sessions at once,** each one seen waiting for the lock: simultaneous edits, the same request
  twice, the same new code or barcode, the owner's helper against a confirmation in both orders,
  overlapping batches, permission removed while waiting; searching and printing do not wait.
- **Previews.** Nothing but the preview is written; stale, expired, altered, another person's and used ones
  are refused; at most five per person.
- **Failure.** An error in the last write undoes the whole batch. A migration that fails half-way leaves the
  previous release verifying, and `install` resumes.
- **What must not move.** Pieces, labels, reprints, counts, history and the ordinary search are the same
  before and after.
- **Size.** 1000 rows with every field full, through PostgREST. With 100,000 products, on this computer: a
  page 24 to 67 ms, a search 110 ms, a preview of 1000 rows 100 ms, its confirmation 107 ms (limit: 8 s).

**Do the tests notice defects?** 34 deliberate defects were put into the functions, one at a time. The SQL
suite caught 29 and the races the 4 about locking. One changes nothing observable: the operation of
a repeated request is already implied by its payload.

## 5. Catalog differences

| Catalog | Facts | Added | Changed or removed |
|---|---|---|---|
| Rhino replay | 218 → 235 | 10 functions, 7 execute grants | none |
| `expected/catalog-rhino.txt` | 224 → 241 | the same 17 | none |
| `expected/catalog-standalone.txt` | 245 → 309 | those 17, and 11 private functions, 3 private tables with their columns, constraints and indexes, 1 sequence | none |

The only grants are `EXECUTE` on the seven public functions, to `authenticated`. The equivalence allowlist
did not change. `verify.sql` and `security.sql` got stricter: they require the new objects where they
belong, refuse them elsewhere, and accept the ninth permission only with the standalone source.

## 6. The Platform, in a throwaway clone

`627754a` cloned into the scratch folder; its repository was only read.

| Run | Result |
|---|---|
| Its unit tests with Phase 2's Stock | 109 of 109 |
| The same with this Stock | refused: its lock pins the files, as it should |
| With the lock refreshed in the clone | 102 of 109; the 7 failures are tests that assume Stock has no later migration |
| Its live integration, with two row counts changed (4 → 5) | passed for standalone and for rhino |
| Phase 2 installation made by its engine, then this Stock | standalone 8/26 → 9/28, or 9/27 when a grant had been removed; rhino 8/25 stays; no drift |

The list of tests to change is in the hand-off, §10.

## 7. Failed attempts

- `verify.sql` did not compile at first: PL/pgSQL ended an `IF` at the `THEN` of a `CASE`. The first
  installation showed it; fixed with parentheses.
- `test:access-ledger` failed 9 of 17 on customer B: the suite listed Stock's ledger rows by hand, without
  later migrations. It now derives them from the files; both customers were run again in full.
- `product-upgrade.sh` first expected `stock-db.sh verify` to fail while a migration is pending. It reports
  it and checks the history only, by design; the test now asks the full check directly.
- One race expected the owner's helper to succeed after waiting. It fails with `23505` and changes nothing;
  the test records that (§8).
- A run of the deliberate defects on a database with leftovers of the races "caught" all 34. It was
  discarded and repeated on a clean one.
- Two assertions were too weak and were rewritten: "no write" compared a row with itself, and paging did
  not notice repeated products.

## 8. Open decisions and limitations

Added on 2026-12-28: `20261228000001_stock_product_preview_discard.sql` adds what this phase lacked, a way to discard
a preview and a clean-up of expired ones. Its evidence is in `docs/platform/phase-3-fixes-handoff.md`. The results
above are those of 3A alone.

**For the owner, before release:**

1. `super_admin` and `admin` get `stock.manage.products` when the permission is created, also in an
   installation that is upgraded.
2. New codes and changed barcodes with control or invisible characters are refused. This was not in the
   request; the reason is that a code can never be corrected.
3. The record of changes (with the person's e-mail) and the answers to requests are kept for ever. There is
   no screen or function to read them, and no cleaning.

**Limitations:**

- `private.stock_put_product` still clears the barcode and metadata by default and is not recorded: it is
  the owner's, unchanged. If it meets an open change that creates the same code, it fails with `23505` and
  must be run again.
- A database restored from a copy of another accepts that one's unexpired previews: the copy has the same
  installation record.
- A change to the metadata of a product makes an open edit or preview of it stale.
- PostgREST answers HTTP 500 for `55000` and `P0002`; 3B must read the code.
- PostgreSQL 17 only; the manifest says 15 or later and that was not tested.
- Not tested on a hosted project.

## 9. Changed paths

New: `supabase/migrations/20261227000001_stock_product_admin.sql`, `tests/db/product_admin_refused.sql`,
`tests/standalone/db/{product_admin,product_paths}.sql`,
`tests/standalone/{product-concurrency.sh,product-rpc.test.ts,product-upgrade.sh}`,
`tests/standalone/fixtures/catalog-rhino-before-20261227000001.txt`,
`docs/platform/phase-3a-handoff.md`, this file.

Changed: `supabase/module/{module.json,checks/verify.sql,checks/security.sql,expected/catalog-*.txt}`,
`tests/db/run.sh`, `tests/standalone/{env,integrity,access-ledger,pathb-undo}.sh`,
`tests/standalone/db/registration.sql`, `package.json` (one script), `README.md`, eleven files in
`docs/platform/`, `.claude/skills/rhino-stock/{SKILL,platform}.md`. The evidence of Phases 1B, 1C and 2B was
not touched.

## 10. Rollout and rollback

Order: migration on Rhino by the owner, merge, Platform's review and pin, customers, and only then the app
of 3B and 3C. Rhino's undo is in the migration's header and tested; a module installation goes back by
denying the permission or with a newer migration. Details: hand-off, §11.

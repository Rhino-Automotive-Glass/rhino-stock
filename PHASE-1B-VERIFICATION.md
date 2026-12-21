# Phase 1B verification: standalone Stock database foundation

State on 2026-12-20. Built on base commit `bf7fe30` and verified as recorded below; then, at the
owner's request, `20261220000001` was applied in production (2026-12-20) and the work merged. Before
that, production was only read: read-only catalog queries (metadata, no rows).

**Remediation (2026-12-20, on `96251d0`; merged as `c347c1c`, PR #38):** the independent review found
that a missing ledger record and a modified product-source file both passed verification. Fixed and
re-verified in §11.

**Access's ledger contract (2026-12-20, on `c347c1c`):** the test harness read the shared
ledger's SQL out of Access's shell script and silently installed without it when Access moved it. It now
uses the contract Access publishes, and refuses without it (§12). The rest of this file describes the
original Phase 1B run unless §11 or §12 says otherwise.

## 1. Acceptance checklist

| # | Criterion | Status | Evidence (§) |
|---|---|---|---|
| 1 | Dependency audit with classifications; discrepancies vs production | ✅ | `docs/platform/dependency-matrix.md`; production catalog = replay, 212/212 facts (§6.10) |
| 2 | Explicit Access ↔ Stock contract; install fails clearly and safely | ✅ | `supabase/module/checks/access-contract.sql`, `docs/platform/access-integration.md`; `npm run test:prereq` (§6.4) |
| 3 | Clean standalone install from a fresh Access DB, no Rhino apps, no dump, no Rhino user ids, no sibling history | ✅ | `supabase/module/`, `scripts/stock-db.sh`; customer B (§6.2); `verify --expect-empty` on every rebuild |
| 4 | Integrity fixes (20261219000001/2) preserved | ✅ | same DB/API/browser suites pass on Path B, customer A and customer B (§6.1–6.3) |
| 5 | Permissions registered through Access's API; 8 keys, default matrix; repeatable; no escalation; overrides/denials; reinstall keeps customer grants; no-role behaviour | ✅ | `register.sql`; `tests/standalone/db/registration.sql` (§6.2) |
| 6 | Product interface + two adapters; explicit configuration; never falls back to Rhino | ✅ | `docs/platform/product-interface.md`; `products_standalone.sql`, `products_rhino.sql`; API 503 test (§6.2, §6.5) |
| 7 | Local product search (no token forwarding, authz, shape, active only, zeros, limits, errors); numeric SKU vs piece number | ✅ | `src/app/api/inventory/search/route.ts`; `tests/api/products.test.ts` (7 tests); unit tests; e2e uses the real search (§6.1–6.3) |
| 8 | Database security invariants | ✅ | `supabase/module/checks/security.sql` on A and B; Rhino Code's invariants on Path B (§6.6) |
| 9 | Reproducible provisioning commands; local-only guards; deterministic; idempotent; clean install empty | ✅ | `npm run db:*`, `tests/standalone/env.sh`; determinism and idempotency (§6.7) |
| 10 | Path A and Path B; separate incremental migration; documented order and rollback; never the baseline on Rhino | ✅ | `20261220000001_stock_product_interface.sql`; `npm run test:pathb-undo`; installer refuses Rhino DB (§6.8) |
| 11 | Regression + new tests; mocked vs real distinguished | ✅ | §5, §6. The product-search stub was **removed**; everything listed runs against real local Supabase |
| 12 | Two-customer isolation with real authenticated API requests; B never contacts Rhino Code; no production | ✅ | `npm run test:integration` (12 tests, network guard) (§7) |
| 13 | Documentation | ✅ | `docs/platform/*` (14 files), README, skill, this file |
| 14 | Phase 1C module interface | ✅ | `supabase/module/module.json`, `docs/platform/phase-1c-handoff.md` |
| 15 | Migration history and source integrity (remediation): required records, both ledgers reconciled, immutable installed files, guarded registration refresh, read-only verification, no implicit repair | ✅ | `npm run test:integrity`: 35/35 on A and B, failing before the fix (§11) |
| 16 | The shared ledger comes from Access's published contract; no silent installation without it; explicit `ACCESS_LEDGER=off` still works; Access's records verified before and after Stock | ✅ | `npm run test:access-ledger`: 17/17 on A and B (§12) |

## 2. Dependencies and versions

| Component | Version |
|---|---|
| rhino-stock base commit | `bf7fe30` (+ the Phase 1B work) |
| **rhino-access (Phase 1A)** | `3f107aa` on `main` (merge of PR #24, "phase-1a-standalone-access"), clean tree. Earlier runs in this session used `31054b0` + the same files uncommitted; the two Access files installed are byte-identical in both |
| Access install plan used | `supabase/baseline/access.sql` sha256 `748cc3df5a08e48e…`; `supabase/migrations/20261221000000_access_module_registry.sql` sha256 `b871856ae6a56302…` (recorded per environment in `tests/standalone/.state/<env>.access`) |
| Rhino Code schema copy (Path B only) | `../rhino-product-code-description/supabase/e2e/schema.sql` |
| Supabase CLI | 3.0.0 (Postgres 17.11 in the stacks) |
| psql | 18.6 · Docker 29.7.1 · Node 26.8.1 |
| App | next 16.5.3, react 19.3.1, @supabase/ssr 0.8.0, supabase-js 2.93.3, auth-ui 0.9.2, Playwright 1.66.0 (Chrome) |

Stock module files (sha256 prefix): `baseline/stock.sql` `ff188cefef270f8e`, `products/standalone.sql`
`b5a8a20df3d34b75`, `products/rhino.sql` `05303aa6666bc498`, `register.sql` `c3caa5f6fe3a41ec`,
`checks/access-contract.sql` `5d9b233b3c2e0394`, migration `20261220000001` `fd73961dbfb4d7ca` (header records the production apply; SQL unchanged).

## 3. Exact commands

Needs Docker, Supabase CLI, `psql`, Chrome, and next to this repo: `rhino-access` (Path A) and
`rhino-product-code-description` (Path B schema copy). `.env.local` (production) is never read by any
of these: `tests/serve.sh` sets the Supabase URL and key from the local stack and refuses non-local ones.

```bash
# existing suites (Path B: Rhino replay in tests/stack)
npm test && npm run lint && npx tsc --noEmit && npm run build
npm run test:db && npm run test:api && npm run test:e2e

# module installations (Path A)
npm run db:start -- customer-a && npm run db:start -- customer-b
npm run test:prereq                          # refusals, then a real install (customer B)
npm run test:standalone:db -- customer-a     # and -- customer-b
npm run test:standalone:api -- customer-a    # and -- customer-b
npm run test:standalone:e2e -- customer-a    # and -- customer-b
npm run test:security -- customer-a          # and -- customer-b
npm run test:equivalence                     # replay vs module, drift, determinism
npm run test:integration                     # two-customer isolation
npm run test:later-migrations                # upgrades of module installations
npm run test:pathb-undo                      # rollback of 20261220000001 (needs tests/stack loaded)
npm run test:integrity                       # 35 ledger/source-integrity cases on B, then A
npm run test:integrity -- all --against 96251d0   # the same cases against the pre-fix installer
npm run test:access-ledger                   # 17 shared-ledger contract cases on B, then A
npm run test:access-ledger -- customer-b --against c347c1c   # against the env.sh that fell back silently

# the replay suites in a separate disposable project instead of tests/stack (ports 5963x)
STOCK_STACK_DIR=tests/standalone/legacy npm run test:db    # also test:api, test:e2e,
                                                           # test:equivalence, test:pathb-undo

# a clean customer by hand
npm run db:rebuild -- customer-b             # empty project → Access → Stock → verify --expect-empty
DB_URL=postgresql://postgres:postgres@127.0.0.1:59622/postgres bash scripts/stock-db.sh status

# clean up
npm run db:stop -- customer-a && npm run db:stop -- customer-b
(cd tests/standalone/legacy && supabase stop)
```

## 4. Expected objects, roles and permissions (clean installation)

| | Expected |
|---|---|
| Access | 6 roles (super_admin 100, admin 80, editor 60, quality_assurance 50, approver 40, viewer 10), `access` app, its ledger rows |
| Stock tables | `product_stock`, `stock_areas`, `stock_racks`, `stock_pieces`, `stock_piece_events`, `private.stock_put_down_requests`, `private.stock_module_state`, `private.stock_schema_migrations` (+ `stock_products` when standalone) |
| Views | `stock_piece_counts`, `stock_hand_pieces`, `stock_hands`, `stock_movement_places`, `stock_movement_people` (security_invoker) |
| Public RPCs | 11 (`module.json → provides.api`) |
| Registration | `connected_apps.stock` (active with URL when `STOCK_APP_URL` given), 8 `stock.*` permissions, 26 grants (matrix in `docs/platform/module-registration.md`) |
| Data | none: 0 users, products, areas, racks, pieces, events, counts |
| Catalog | equal to `supabase/module/expected/catalog-<source>.txt` |

Product source configuration: `STOCK_PRODUCT_SOURCE=standalone` (customer B) or `rhino` (customer A,
over a **synthetic** `public.product_codes` with only the columns the adapter reads). No default.

## 5. Expected test results

| Suite | Path B (Rhino replay) | Customer A (`rhino`) | Customer B (`standalone`) |
|---|---|---|---|
| Unit `npm test` | 73/73 | — | — |
| DB suites (6 existing + concurrency) | pass | pass | pass |
| `registration.sql` | — | pass | pass |
| `products_rhino.sql` / `products_standalone.sql` | pass (rhino) | pass | pass |
| Security | Rhino Code invariants pass | Stock invariants pass | Stock invariants pass |
| API (`tests/api`, 44 tests incl. 7 product search) | 44/44 | 44/44 | 44/44 |
| Browser (`tests/e2e`) | 117 passed (+ new numeric-code test: spec 12/12) | 117 passed (+ spec 12/12) | 117 passed (+ spec 12/12) |
| lint / tsc / build | clean / 0 / 0 | | |

## 6. Evidence (runs of 2026-12-20)

### 6.1 Path B — Rhino replay (`tests/stack`)
- `npm run test:db`: "All database checks passed" — every migration replayed **including
  `20261220000001`**, then all DB suites, `tests/standalone/db/products_rhino.sql`, Rhino Code's
  `security-invariants.sql`, concurrency.
- `npm run test:api`: 44 pass, 0 fail. `npm run test:e2e`: 117 passed (3.7 min), no product-search stub.

### 6.2 Customer B — Access + Stock, standalone products, no Rhino Code
- `test-db`: stock_pieces, stock_racks, label_corrections, move_pieces, integrity, movement_review,
  registration, products_standalone → PASS; concurrency passed; security invariants passed.
- `test-api`: 44/44. `test-e2e`: 117 passed (3.9 min).

### 6.3 Customer A — Access + Stock, Rhino-compatible products (synthetic `product_codes`)
- `test-db`: same eight suites (products_rhino) → PASS; concurrency; security.
- `test-api`: 44/44. `test-e2e`: 117 passed (3.8 min).

### 6.4 Prerequisites (`npm run test:prereq`)
- Empty project → refused ("Access prerequisites are missing or incompatible"), no Stock object left.
- Access baseline without `20261221000000` → refused, names the migration, nothing left.
- Missing `STOCK_PRODUCT_SOURCE` → refused before connecting.
- Then real Access + Stock install → installed, verified.

### 6.5 Product search
- DB: prefix, case, leading zeros (`000` → `000123`), `12` → `123` only, inactive/archived/draft not
  offered, `%`/`_` literal, barcode exact (standalone), limit clamp 1..50, 22023 for empty/65 chars,
  42501 for approver/viewer/norole/anon; print/correct refuse inactive or missing products (P0002);
  numeric codes stored as text; referenced product cannot be deleted; deactivated product's pieces
  still readable/countable/movable.
- API: same through `/api/inventory/search`; 403 for approver/viewer/norole; 307/401 signed out;
  400 messages in Spanish; **503 "no está configurada"** when the interface is a stub — and no call
  elsewhere.
- Unit: `parseProductSearch`, `toProductResults`; `parseLabelSearch`/`searchQuery`/`pieceOrCodePrefix`
  for the numeric code vs piece number rule.

### 6.6 Security
- `stock-db.sh security` on A and B: "Security invariants passed" (notice: Access's
  `private.platform_migrations` and `private.pending_user_removals` have no RLS — not Stock's; the
  `private` schema is not exposed; reported).
- Access's own `tests/security.sql` on a combined database stops at "Unreviewed views:
  stock_piece_counts, …" — expected per Access's hand-off (it reviews Access objects only).

### 6.7 Determinism, idempotency, drift, equivalence (`npm run test:equivalence`)
- Equivalence: Rhino replay (218 Stock facts) vs customer A → 36 differences, all allowlisted
  (21 module-ledger facts, 15 legacy `service_role` grants). Mutation check: removing the
  `service_role` rules leaves 15 unexpected lines → the check fails as it should.
- Drift: A and B equal `supabase/module/expected/`.
- Determinism: two rebuilds of B → identical whole-database catalog (458 facts, §6.11).
- Idempotency: `install` on an installed database → same whole-catalog sha256, "application already
  registered, 0 new permission(s)", 8 permissions / 26 grants.

### 6.8 Upgrades and rollback
- `npm run test:later-migrations`: a later migration is applied once and recorded in Stock's ledger
  **and** `private.platform_migrations`; a second run applies nothing; an edited applied file, a
  ledger entry without its file, and a file without its own `BEGIN;`/`COMMIT;` are refused (nothing
  changed).
- `npm run test:pathb-undo`: the undo in the migration header, run in a rolled-back transaction,
  yields exactly the 212-fact catalog from before `20261220000001`.
- Installer on a database with Stock tables but no ledger (the Rhino shape) → refused.

### 6.9 Platform ledger
Customer installs record Access's files and Stock's (baseline, product-source, registration, later
migrations) in `private.platform_migrations`, each in the same transaction as its file; `verify.sql`
checks both ledgers agree.

### 6.10 Production reconciliation (read-only, 2026-12-19)
`checks/catalog.sql` (scope `stock`) on production via `supabase db query --remote … --read-only`:
212 facts, identical to the replay through `20261219000002`. Saved as
`tests/standalone/fixtures/catalog-rhino-before-20261220000001.txt`. No customer inventory read.

### 6.11 Final sweep against Access `3f107aa`
Re-run after Access was merged upstream and after the last code change (logs in the session scratchpad):

| Command | Result |
|---|---|
| `npm test` | 73 pass, 0 fail |
| `npm run lint` · `npx tsc --noEmit` · `npm run build` | clean · exit 0 · exit 0 ("Compiled successfully") |
| `npm run test:prereq` | 4 PASS (no Access; Access without registry; no product source; then real install) |
| `npm run test:standalone:api -- customer-a` / `-- customer-b` | 44/44 · 44/44 |
| `npm run test:equivalence` | equivalence 218 facts / 36 allowed; drift none on A and B; determinism: two rebuilds → same **458-fact** whole-database catalog (sha256 `9d07dcdf90cea586…`; Access + Stock + both ledgers), clean each time |
| `npm run test:security -- customer-a` / `-- customer-b` | Security invariants passed (notice: Access's `private.platform_migrations`, `private.pending_user_removals` have no RLS — not Stock's) |
| `npm run test:integration` | 12/12; network guard: only the Next.js dev npm version check, refused |
| `npm run test:later-migrations` · `npm run test:pathb-undo` | 5 PASS · PASS (212 facts) |
| `tests/e2e/movements.spec.ts` (with the new numeric-code test) on Path B, A, B | 12/12 each |

The full browser suite (117 tests) ran once per database before the Movimientos numeric-code test was
added (now 118); that new test and its spec were then run on all three databases.

## 7. Isolation steps and evidence (`npm run test:integration`)

1. Rebuild A and B with the fixture: same 7 accounts by e-mail, same product codes and ids, same racks.
   Add `A-ONLY-1` to A's `product_codes`, `B-ONLY-1` to B's `stock_products`; deny A's admin
   `stock.print.labels`.
2. App on :3100 wired to A (network guard preloaded in the server and the test): A's search finds
   `A-ONLY-1`, not `B-ONLY-1`; prints labels **1, 2** (RQ00003GT), scans 1 into A14; A's admin → 403;
   a session from B → 307/401 on API and pages.
3. App wired to B: B finds `B-ONLY-1`, not `A-ONLY-1`, and `000123`; prints labels **1, 2, 3**
   (RS00170GT) — same numbers, other pieces; B's admin prints (A's denial does not reach B); a session
   from A → rejected.
4. Databases: A holds `1:RQ00003GT:in_rack:A14 2:RQ00003GT:printed`, B four RS00170GT labels; events
   `printed,printed,scanned_in` vs 4 `printed`; denial only in A; launcher URLs 3201 vs 3202; same
   e-mails, different password hashes; A has no `stock_products`, B has no `product_codes` and no
   function mentioning it; the two Auth servers publish disjoint signing key ids.
5. Network guard: 13 Node.js processes guarded; the only outside attempt was the Next.js dev server's
   npm version check (`registry.npmjs.org`, refused); nothing towards Rhino Code, Supabase cloud or any
   other host. The guard was proven to refuse `fetch('https://code.app.rhinoautoglass.mx/…')`.

Result: 12/12 tests pass.

## 8. Known limitations

- The isolation test runs one app at a time: two Supabase sessions on one host (`localhost`) share the
  cookie name. In production each customer has its own host (Phase 2: cookie domain, QR domain).
- The network guard sees Node.js code only (not Turbopack's native downloads, e.g. Google Fonts).
- Customer A's `product_codes` is synthetic (adapter columns only). The Rhino adapter is also tested on
  the real Rhino Code schema copy (Path B).
- Phase 1B's installer accepts only local databases; hosted provisioning is Phase 1C.
- No product import/admin UI (out of scope); products are loaded with `private.stock_put_product`.
- Access's `tests/security.sql` cannot run unchanged on a combined database (see §6.6).
- Path B tests reload `tests/stack`, the existing disposable test database, as `npm run test:db` always
  does; no other developer database was touched. Docker projects of other repos were left running.

## 9. Unresolved production concerns

1. `20261220000001` was applied in production on 2026-12-20 before the merge: read-only before
   (212 facts = fixture, no drift) and after (218 facts = the local replay; `search_stock_products`
   present, not executable by `anon`). Search is now limited to users with create/adjust/print —
   those are the only screens with the search box.
2. Rhino keeps legacy `service_role` grants on Stock objects and level-based read policies (candidates
   in the dependency matrix; not changed).
3. The old route allowed up to 100 results from Rhino Code (the app asked for 20); the new one caps at 50.

## 10. Reviewer instructions

1. Read `docs/platform/architecture.md`, then `access-integration.md` and `product-interface.md`.
2. Check out rhino-access next to this repo, at a revision that publishes `provisioningLedger` in
   `supabase/module.json` (`f1372c2` or later, §12.4), and rhino-product-code-description for Path B.
3. Run §3 top to bottom; compare with §5. Each customer command rebuilds only its own local project.
4. Spot checks: `bash scripts/stock-db.sh plan`; `DB_URL=… bash scripts/stock-db.sh status`; try
   `STOCK_PRODUCT_SOURCE= …install` and an install on `tests/stack` (both refused).
5. Diff review: `git status` — new: `supabase/module/`, `scripts/stock-db.sh`, migration
   `20261220000001`, `tests/standalone/`, `tests/db/concurrency.sh`, `tests/api/products.test.ts`,
   `src/app/lib/inventory/product-search*.ts`, `docs/platform/`; changed: search route, label/movement
   search parsing, `EtiquetadoSearch` error text, test harness parameterization, seed products,
   e2e stub removal, README, skill, `.gitignore`, `package.json` scripts.

## 11. Remediation: migration history and source integrity (2026-12-20)

### 11.1 Defects and root causes

| Defect (review) | Root cause |
|---|---|
| A: deleting the `product-source` row from `private.stock_schema_migrations` still verified | `checks/verify.sql` compared the ledgers in one direction only (each private record must be mirrored) and never required the baseline, product-source and registration records, their kinds or their names. A record missing from the private ledger was simply not looked at |
| B: a comment appended to `products/standalone.sql` still installed and verified | the installer compared only the baseline's checksum on reinstall, never the installed product source's; `verify` had no filesystem checks at all |
| Found while fixing | reinstall ran the registration step before checking migration files and wrote the shared ledger with an `ON CONFLICT … DO UPDATE` upsert plus an unconditional private update: a missing or conflicting shared registration record was silently re-created or overwritten (silent repair), and every reinstall changed ledger timestamps |

### 11.2 What changed

- `checks/verify.sql` (database only, read-only): requires exactly one baseline/product-source/
  registration record with the expected kind and name; migration records 14-digit, after the
  baseline, named after their version; checksum form; installation-record validity; the installed
  product interface matching the recorded source; and **both directions** of reconciliation with
  `private.platform_migrations` (versions, checksums, names). New setting `stock.verify.scope`
  (`all` default, unchanged behaviour for Phase 1C; `history` before pending steps).
- `scripts/stock-db.sh`: file checks (immutable baseline, installed product source and applied
  migrations; later files' names, duplicates, order and shape; module version, baseline and Access
  contract against the manifest). Every check runs before any change on an installed database;
  failures list every problem and exit 1 with "Nothing was changed". Shared rows are plain `INSERT`s;
  the registration is refreshed only when `register.sql` changed, in one transaction with guarded
  updates of both records and `verify.sql`. A repeat install with nothing to do runs no write
  transaction. `verify` (and `--database-only`), `status`, `check`, `security`, `catalog`, `drift`
  run read-only (`default_transaction_read_only=on`). Plan output byte-identical.
- `module.json`: new `integrity` key; every key Phase 1C compares is unchanged (its
  `checkStockContract` and `checkStockPlan` accept the new files, run read-only from its checkout).
- Docs: `standalone-provisioning.md` (records, reconciliation, who checks what, refresh, Recovery),
  `phase-1c-handoff.md` (items 1–10, fingerprints, required repin), `access-integration.md`,
  `migration-strategy.md`, `module-registration.md`, the skill.
- Tests: `tests/standalone/integrity.sh` (`npm run test:integrity`); `env.sh` hooks
  (`STOCK_INSTALLER`, `ACCESS_LEDGER=off`); the replay suites accept `tests/standalone/legacy`.

### 11.3 Integrity cases, before and after

Each case works on disposable copies of the files and a freshly built customer; the database is
fingerprinted (both ledgers, installation record, Access rows, whole catalog) before and after every
refused operation. "Before" = `npm run test:integrity -- all --against 96251d0` (the merged installer,
`verify.sql` and `module.json`): 28 failures on B, 27 on A. After: 35/35 on both.

| # | Case | Before (B / A) | After (B / A) |
|---|---|---|---|
| 01 | Missing private baseline record | **fail** / **fail** | pass / pass |
| 02 | Missing private product-source record | **fail** / **fail** | pass / pass |
| 03 | Missing private registration record | **fail** / **fail** | pass / pass |
| 04 | Missing shared baseline record | pass / pass | pass / pass |
| 05 | Missing shared product-source record | pass / pass | pass / pass |
| 06 | Missing shared registration record | **fail** / **fail** | pass / pass |
| 07 | Required record missing from both ledgers | **fail** / **fail** | pass / pass |
| 08 | Unexpected private ledger records | **fail** / **fail** | pass / pass |
| 09 | Unexpected shared Stock ledger record | **fail** / **fail** | pass / pass |
| 10 | Conflicting checksums between ledgers | **fail** / **fail** | pass / pass |
| 11 | Incorrect file identity | **fail** / **fail** | pass / pass |
| 12 | Incorrect record kind | **fail** / **fail** | pass / pass |
| 13 | Incorrect installed product-source configuration | **fail** / pass | pass / pass |
| 14 | Valid installation without the optional shared ledger | **fail** / **fail** | pass / pass |
| 15 | Unrelated module records preserved unchanged | pass / pass | pass / pass |
| 16 | Changed baseline file | **fail** / **fail** | pass / pass |
| 17 | Changed standalone product-source file | **fail** / **fail** | pass / pass |
| 18 | Changed Rhino-compatible product-source file | **fail** / **fail** | pass / pass |
| 19 | Missing selected product-source file | **fail** / **fail** | pass / pass |
| 20 | Modified previously applied migration | **fail** / **fail** | pass / pass |
| 21 | Missing previously applied migration | **fail** / **fail** | pass / pass |
| 22 | Duplicate migration versions | **fail** / **fail** | pass / pass |
| 23 | Invalid migration history | **fail** / **fail** | pass / pass |
| 24 | Legitimately pending migration | **fail** / **fail** | pass / pass |
| 25 | Intentional registration refresh | **fail** / **fail** | pass / pass |
| 26 | Repeated installation produces no unintended changes | **fail** / **fail** | pass / pass |
| 27 | Existing permission overrides survive repeated installation | **fail** / **fail** | pass / pass |
| 28 | Existing customer grants survive registration refresh | pass / pass | pass / pass |
| 29 | Corrupted history prevents registration mutations | **fail** / **fail** | pass / pass |
| 30 | Corrupted history prevents pending migrations | **fail** / **fail** | pass / pass |
| 31 | Failed migration rolls back both ledger writes | **fail** / **fail** | pass / pass |
| 32 | Interrupted installation can safely resume | pass / pass | pass / pass |
| 33 | Product-source switching remains prohibited | pass / pass | pass / pass |
| 34 | Verification performs no database mutations | **fail** / **fail** | pass / pass |
| 35 | Repeated clean builds produce equivalent database catalogs | pass / pass | pass / pass |

Cases passing before the fix guard properties the old code already had (04–05: the one-way check
caught a missing mirror; 13 on A: the adapter check; 15, 28, 32, 33, 35).

Direct reproduction of the review on customer B after the fix: deleting `product-source` from
`private.stock_schema_migrations` in a transaction → `verify.sql` fails with "Missing Stock ledger
record product-source (product_source) in private.stock_schema_migrations" and "Only in
private.platform_migrations (module stock), missing from private.stock_schema_migrations:
product-source"; a comment appended to a temporary copy of `products/standalone.sql` → `verify` and
`install` both exit 1 ("product-source: supabase/module/products/standalone.sql differs from the file
installed here (installed b5a8a20df3d3, checkout c6b0d3f0546f)"), ledgers byte-identical.

### 11.4 Full regression after the fix (fresh disposable environments)

| Command | Result |
|---|---|
| `npm test` · `npm run lint` · `npx tsc --noEmit` · `npm run build` | 73/73 · clean · clean · built |
| `npm run test:prereq` | 4 PASS (no Access; Access without the registry API; invalid configuration; real install) |
| `npm run test:standalone:db -- customer-a` / `-- customer-b` | all database checks passed (rhino / standalone) |
| `npm run test:standalone:api -- customer-a` / `-- customer-b` | 44/44 · 44/44 |
| `npm run test:standalone:e2e -- customer-a` / `-- customer-b` | 118/118 · 118/118 |
| `npm run test:security -- customer-a` / `-- customer-b` | security invariants passed on both |
| `npm run test:integration` | 12/12; nothing reached outside this computer |
| `npm run test:later-migrations` | 5 PASS |
| `npm run test:integrity` | 35/35 on B and on A |
| `STOCK_STACK_DIR=tests/standalone/legacy npm run test:equivalence` | 218 replay facts, 36 allowed; no drift on A and B; two rebuilds → same 458-fact catalog `9d07dcdf90cea586…` (identical to §6.11: the database schema did not change) |
| `STOCK_STACK_DIR=tests/standalone/legacy npm run test:pathb-undo` | undo gives back the 212-fact catalog |
| `STOCK_STACK_DIR=tests/standalone/legacy npm run test:db` / `test:api` / `test:e2e` | all database checks passed · 44/44 · 118/118 |

The Rhino replay ran in a new project (`rhino-stock-1b-legacy`, ports 5963x), not in `tests/stack`;
customer A and B are their own projects (5961x, 5962x). No production query, remote Supabase
operation, deployment or sibling-repository change was made; Phase 1C's lock was not touched.

### 11.5 Remaining risks

- Phase 1C pins the three changed files: its live suites refused this Stock revision until its owner
  reviewed and repinned (hand-off §9–§10; done at platform `ed79546`). Its install SQL was checked for compatibility by reading
  (record names, shared names, guarded refresh) and with its own contract, plan and fragment checks;
  its live suite was not run against these files.
- Installations made by an earlier Phase 1C build without shared Stock rows now fail verification
  (one-sided records). That is intended; recovery is manual and reviewed (provisioning doc, Recovery).
- Pre-existing installations are not migrated: the module version and the schema are unchanged.

## 12. Access's shared-ledger contract (2026-12-20)

### 12.1 Defect and root cause

`tests/standalone/env.sh` created `private.platform_migrations` from SQL it cut out of Access's
`scripts/db/access-db.sh` with `sed`. Access moved that SQL to a library, then to a file published by its
manifest. The extraction found nothing, and one condition served two cases: `[ -z "$ledger" ] ||
[ "$ACCESS_LEDGER" = off ]`. A failed lookup became an installation without the shared ledger.

Reproduced on `c347c1c` with the current Access files: `env.sh rebuild customer-b` exits 0, prints
"installed" and "verified", and `private.platform_migrations` does not exist. Three suites also hid or
discarded a failed rebuild (`equivalence.sh` and `isolation/run.sh` with `|| true`,
`later-migrations.sh` with its output thrown away).

Only the harness was affected. The installer (`scripts/stock-db.sh`) never creates this table.

### 12.2 What changed

- `tests/standalone/access-contract.mjs` (new): reads `provisioningLedger` and the install plan from
  Access, checks them, and hands over one copy of what it checked. Rules and refusals:
  `docs/platform/access-integration.md`.
- `tests/standalone/env.sh`: checks the contract before the database is reset; creates the ledger and
  checks its columns and key in one transaction; compares Access's records with its plan and runs the
  Access contract check before Stock; after Stock, compares every other module's records with those from
  before, both ledgers with each other, and the product source and registration with the installed files.
  `ACCESS_LEDGER` accepts `on` (default) and `off`, nothing else.
- The three suites above stop, with the output, when a rebuild fails.
- `tests/standalone/access-ledger.sh` (new, `npm run test:access-ledger`): 17 cases on temporary copies
  of Access.
- Nothing under `supabase/`, `scripts/`, `src/`, `tests/db/`, `tests/api/` or `tests/e2e/` changed.

### 12.3 Ledger cases, before and after

"Before" = `npm run test:access-ledger -- customer-b --against c347c1c` (the old `env.sh`): 0 of 17.
After: 17/17 on B and on A, twice (a frozen copy of Access, then its live checkout).

| # | Case | What the old `env.sh` did |
|---|---|---|
| 1 | Installation through the published contract | installed without the shared ledger |
| 2 | No ledger SQL in `access-db.sh` | installed without the shared ledger |
| 3 | Missing `provisioningLedger` | accepted |
| 4 | Unsupported version (`2`, `0`, `"1"`, null, absent) | accepted |
| 5 | Ledger file missing, a directory, unreadable | accepted |
| 6 | Ledger file empty, blank, only comments | accepted |
| 7 | Unsafe path (`..`, absolute, `.`, backslash, URL, empty, not text, link out, link inside) | accepted |
| 8 | Another table in the contract, or in the SQL | accepted |
| 9 | Ledger SQL fails, leaves no table, or another key; then a retry installs | accepted |
| 10 | `ACCESS_LEDGER=off` works without a contract; the default refuses that database | installed correctly, but did not say it was deliberate (the case stops there) |
| 11 | `load`, `reset` + `provision`, `ACCESS_LEDGER=on` always have the ledger; `off` is refused on them | installed without the shared ledger |
| 12 | Access's and another module's records survive Stock; an installer that touches them is caught | Access had no records |
| 13 | Access's internal scripts moved elsewhere | stopped, without saying why |
| 14 | Provisioning again keeps grants, overrides, labels and all records | no shared ledger to keep |
| 15 | Invalid JSON, another module, another schema version, malformed contract, transaction control or psql commands in the SQL, wrong or failing plan | invalid JSON stopped it, without a clear message |
| 16 | Access record missing, extra, renamed or with another checksum; Access function missing; ledger dropped; database not empty | accepted |
| 17 | `ACCESS_LEDGER` = `OFF`, `false`, `no`, `0`, `'off '` refused; empty = `on` | accepted |

Every refusal on the contract (3–8, 15) leaves the database's fingerprint unchanged: all ledgers,
Access's application, permission and grant rows, and the whole catalog.

### 12.4 Full regression after the change

Run one after another on 2026-12-20, against the live rhino-access checkout: `3f107aa` plus its owner's
then uncommitted work, whose `supabase/provisioning/platform-migrations.sql` is `f70058152bc900c5…`.
Access merged it as `f1372c2` (PR #25) afterwards: every file Stock reads from it is byte-identical to
what was tested, and both customers were rebuilt and verified against that clean commit.

| Command | Result |
|---|---|
| `npm test` · `npm run lint` · `npx tsc --noEmit` · `npm run build` | 73/73 · clean · clean · built |
| `npm run test:prereq` | 4 PASS |
| `npm run test:integrity` | 35/35 on B and on A |
| `npm run test:access-ledger` | 17/17 on B and on A |
| `npm run test:standalone:db -- customer-a` / `-- customer-b` | all database checks passed (rhino / standalone) |
| `npm run test:standalone:api -- customer-a` / `-- customer-b` | 44/44 · 44/44 |
| `npm run test:standalone:e2e -- customer-a` / `-- customer-b` | 118/118 · 118/118 |
| `npm run test:security -- customer-a` / `-- customer-b` | security invariants passed on both |
| `npm run test:integration` | 12/12; nothing reached outside this computer |
| `npm run test:later-migrations` | 5 PASS |
| `STOCK_STACK_DIR=tests/standalone/legacy npm run test:equivalence` | 218 replay facts, 36 allowed; no drift; two rebuilds → the same 458-fact catalog `9d07dcdf90cea586…` (as in §11.4: the schema did not change) |
| `STOCK_STACK_DIR=tests/standalone/legacy npm run test:pathb-undo` | undo gives back the 212-fact catalog |

The two replay suites ran in the separate `rhino-stock-1b-legacy` project, not in `tests/stack`. No
production access, remote Supabase operation, deployment or sibling-repository edit was made.

### 12.5 Remaining risks

- With a rhino-access older than `f1372c2`, every command that installs a customer here refuses
  ("Access does not publish provisioningLedger"), as intended.
- The platform's live suites were not run from here (hand-off §11 has what was checked).

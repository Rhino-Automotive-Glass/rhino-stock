# Phase 4A verification: seeing the inventory, and readiness for activation

State on 2026-12-28, in the working tree on `main` `f6c8d93` (the Phase 3 baseline), before committing it. The author ran everything
below on this computer, on disposable local Supabase projects with synthetic people and records. No hosted database, production
setting, mail, deployment, publication, commit, push, pull request or merge. This report does not approve a release.

Contract, order of release, decisions and what the Platform must change:
[`docs/platform/phase-4a-handoff.md`](docs/platform/phase-4a-handoff.md). Surfaces and permissions:
[`docs/platform/security-model.md`](docs/platform/security-model.md#seeing-the-inventory).

**Later, on 2026-12-28:** at the owner's request the migration was applied in Rhino production, and then this was merged.
What was checked there, read-only, before and after: [production compatibility](docs/platform/production-compatibility.md#seeing-the-inventory-20261228000002-applied-on-2026-12-28).
The rest of this report keeps the state of the tests.

## 1. Results

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | The current behaviour recorded, and the required denial failing before the fix | PASS | §2 |
| 2 | A denial wins in the database for pieces, history, counts, totals, places, movements and filters, whatever the role or the other permissions | PASS | `inventory_view.sql`, `view-denial.sql` on the replay, A and B |
| 3 | Without a role or a session: as restricted as before; no wider grants | PASS | same; `security.sql`; catalogs: no API role gains anything but the two new functions for `authenticated` |
| 4 | Scan, print, approve, adjust, racks and products do not give the inventory, and work without it | PASS | same; API and browser tests by number |
| 5 | Blind counts stay blind | PASS | existing suites; the list open while `approve` is removed |
| 6 | Denial and restoration in an open session, stale tabs, Back, no connection, another account | PASS | `tests/e2e/inventory-view.spec.ts` |
| 7 | A failed lookup closes, and is not called a refusal or an empty list | PASS | API 503 test; browser test |
| 8 | People with the permission notice nothing | PASS | every older suite; only one older expectation changed (§4) |
| 9 | Both product sources and the Rhino database; applied SQL, baselines, adapters and ledgers untouched | PASS | §3; hashes in §6 |
| 10 | Fresh installs, upgrade from exactly Phase 3, failure and retry, repeats | PASS | `test:view-upgrade`, `test:prereq`, `test:integrity`, `test:access-ledger` |
| 11 | A second customer with the same numbers and e-mails is not affected | PASS | `test:integration`: denied in A, unchanged in B |
| 12 | An operator can check identity, address, source, migrations and clean-up before activation | PASS locally | `tests/standalone/activation.sh`; not tried on a hosted project |
| 13 | What Rhino production has | PASS, afterwards | not proven from local records; settled read-only before applying the migration (hand-off, §6) |

## 2. Before and after

A viewer with an individual denial of `stock.view.inventory`, reading directly in the database with their own role and claims. The
new assertions were run on the code of `f6c8d93` before writing the fix; "before" is what they got.

| Rows that the denied viewer reads | Rhino replay | A (Rhino products) | B (own products) | Wanted, and after |
|---|---|---|---|---|
| Pieces | 4 | 4 | 5 | 0 |
| Piece history | 11 | 11 | 12 | 0 |
| Manual counts | 1 | 1 | 1 | 0 |

All nine failed before (`got 4, want 0`, …) and pass now. The assertions marked CURRENT POLICY were replaced. On an installation of Phase 3
in use, denied people read 3 pieces, 8 events, 2 counts, 2 totals and 4 racks before the upgrade, and none after it.

Eight deliberate weakenings of the new rules, each in a transaction rolled back, are all caught by `security.sql`: a policy
by role only; view *or* approve; view without a role; a second read policy; an `ALL` policy; racks for whoever prints (two forms);
a privileged function that counts pieces.

## 3. Suites, on the final files

| Suite | Rhino replay | Customer A | Customer B |
|---|---|---|---|
| Database (`test:db`, `test:standalone:db`) | pass | pass | pass |
| Module security (`test:security`) | — | pass | pass |
| API | 61 of 62, 1 skipped¹ | 62 of 62 | 95 of 95 |
| Browser (Chrome) | 148 of 148 | 148 of 148 | 186 of 186 |
| Read-only suites on a target (`test:target`) | — | 6 + 4 | 6 + 4 |
| Upgrade from Phase 3 (`test:view-upgrade`) | — | pass | pass |
| Upgrade from Phase 2 (`test:product-upgrade`) | — | pass | pass |
| Integrity (`test:integrity`) | — | 35 of 35 | 35 of 35 |
| Shared ledger (`test:access-ledger`) | — | 17 of 17 | 17 of 17 |

¹ "a request for another host is refused by a per-customer installation" does not apply to Rhino's cookie mode; it was skipped before too.

| Once | Result |
|---|---|
| `npm test` | 261 of 261 |
| `npx tsc --noEmit`, `npm run lint` | clean |
| `npm run test:builds` | 9 of 9 real builds as expected |
| `npm run test:integration` | 13 + 4 + 6 pass; nothing reached outside this computer (4 Next.js version checks to `registry.npmjs.org` refused) |
| `npm run test:equivalence` | replay 244 facts, 36 allowed differences; no drift in A and B; two rebuilds identical (534 facts) |
| `npm run test:pathb-undo` | the four undos give back 237, 235, 218 and 212 facts |
| `npm run test:prereq`, `npm run test:later-migrations` | pass |

**The two halves apart**, on the Rhino replay, because they are released apart:

| App | Database | API | Browser |
|---|---|---|---|
| Phase 3 (`f6c8d93`, with its own suites) | with `20261228000002` | 52 of 53, 1 skipped¹ | 131 of 131 |
| Phase 4A (without the tests of this phase) | without it, undone with the documented file | 52 of 53, 1 skipped¹ | 131 of 131 |

So the order protects one case: a person with a denial on the new app and the old database. The first full API run had two
failures in tests, not in the app: both corrected and the API suites repeated in the three installations. The full browser runs
used the final app and browser tests; after them only the comment in the migration's header, the operator's checks and tests of other suites
changed, and the browser tests of this phase were repeated on the replay and A.

Regressions asked for, inside those numbers: cancelled reviews and lost answers of an import (`product-import.spec.ts`), lost
answers of scans, moves, prints and registrations (`scan-out`, `move`, `labels`, `registrar`), permissions that come back
(`product-import`, `inventory-view`), QR codes and Rhino's printed labels (`foreign-labels`, `scan-in`, `qr.test.ts`).

## 4. What the new tests prove

| File | |
|---|---|
| `tests/db/inventory_view.sql` | Each role with the denial, and with other permissions added; without a role; signed out; each table, view and function; the redacted answers of each action, first time and repeated; own hand and own labels |
| `tests/standalone/db/view-denial.sql` | The required denial, and its restoration, with Access's own functions |
| `tests/api/inventory-view.test.ts` (9) | Each role, route and page; the database's API with the same real session, `count=exact` included; the same session denied and restored; an editor by number; counts; failure to read permissions |
| `tests/e2e/inventory-view.spec.ts` (17) | Open pages, stale tabs, Back, reload, no connection, other accounts, CSV and QR links, printing, scanning, moving, racks, the bar for each role |
| `tests/standalone/view-upgrade.sh` | Phase 3 exactly, in use → failure that leaves nothing → retry → repeat; records, grants, denials and both ledgers compared |
| `tests/standalone/activation.sh` | The operator's check: ready, and each reason to stop |
| `tests/standalone/isolation/isolation.test.ts` (+1) | Denied in A; the same e-mail and numbers in B unchanged |

**An older expectation that changed:** `tests/api/target.readonly.test.ts`, for the person without a role: `/api/pieces/1` answers 403, not 404.
The refusal is now the same for a number that exists and one that does not. The Platform runs that file.

## 5. Not covered

- Nothing hosted during the tests. Afterwards only the migration, in Rhino production; the operator's check and `pg_cron` have not been
  tried on a hosted project.
- No real phone, scanner or printed sticker in this phase. The browser tests read QR codes from a recorded video.
- Browsers: Chrome only.
- Denying the permission to a real person in Rhino production: nobody has a denial there.
- By design: what a browser already received stays in its memory until the page is made again; a visible, untouched tab is not asked on a
  timer; the print page does not hide. Reasons in the security model.
- The Platform's `tests/business.ts` was read, not run: it requires the old behaviour and will fail (hand-off, §4).

## 6. Files

SHA-256, final:

| File | |
|---|---|
| `supabase/migrations/20261228000002_stock_inventory_view_permission.sql` (new) | `96037e8adbba14c62d2f2d10e045ce68f012f5e62b8daa01072d4eea9cee8e00` |
| `docs/platform/undo/20261228000002.sql` (new) | `101ecd6a664d816a5898fb073a75a28102ffeeac87319dde5a74c6d53b086279` |
| `supabase/module/module.json` | `996bc07726be29d5ad22823338e581a5d79103921dd84ed599d184e7818e723e` |
| `supabase/module/checks/verify.sql` | `dde593430551c560db8f286ebf02eb6fa5a55e7cf2a6b36f221b51f04ffdd1b9` |
| `supabase/module/checks/security.sql` | `e3e39f2d645e236876a15695581d1bab317910583c99ce0671664f3a16cf9897` |
| `supabase/module/checks/activation.sql` (new) | `da79988b0a44c64d7313234afd2a586de8aed46158699e60242b41d3a3cfcae5` |
| `supabase/module/checks/inventory-viewers.sql` (new) | `a06346e7ce707317c4564efb7af27c24da8b18f7fcc69724871f1aa0075e2343` |
| `supabase/module/expected/catalog-rhino.txt` | `31739e090663b417383b36ab55a94e083f91f5122c8b32bbe2645e5712b51dd2` |
| `supabase/module/expected/catalog-standalone.txt` | `2a0510f5481eb7b8c8e207ec354a07d5497ed52cb7180caa41c393cb00a2460c` |

Unchanged, compared with git and with the Phase 3 record: `20261227000001` (`3bb81709…`), `20261228000001` (`79a4cf61…`), every earlier migration, the
baseline, the product sources, `preview-cleanup.sql` (`4cdeafa4…`), `scripts/stock-db.sh`, `labels.ts`, `label-lists.ts`, `movements.ts`, `qr.ts`.

| Area | Paths |
|---|---|
| Permission and server | `src/app/lib/auth/{inventory-access,permissions,user}.ts`, `src/app/lib/inventory/responses.ts`, `src/app/lib/pieces/{hand,text}.ts`, `src/types/pieces.ts` |
| Routes | `src/app/api/{access,inventory,inventory/[id],pieces/[id],racks/[id]}/route.ts`, `src/app/movimientos/csv/route.ts` |
| Pages | `src/app/page.tsx`, `src/app/{etiquetas,etiquetas/imprimir,lista-inventario,movimientos,p/[id],racks}/page.tsx` |
| Components | `src/components/access/*` (new), `src/components/{InHandLink,MainNav,PageShell}.tsx`, `inventory/InventoryListClient.tsx`, `pieces/{CancelLabel,CorrectProduct,CorrectionPanel,LabelDialog,LabelSheet,MovePieces,ScanIn,ScanOut}.tsx`, `racks/{RackDialog,RackManager}.tsx` |
| Tests | §4, `tests/db/run.sh`, `tests/standalone/{env,pathb-undo,product-upgrade}.sh`, `tests/standalone/fixtures/catalog-rhino-before-20261228000002.txt`, unit tests beside their files, `package.json` (`test:view-upgrade`) |
| Documents | `README.md`, `docs/user-guide.md`, `docs/deployment/{README,activation-readiness}.md`, `docs/platform/*`, the `rhino-stock` skill |

## 7. Run it again

Docker, the Supabase CLI, `psql`, Chrome, and the checkouts `../rhino-access` and `../rhino-product-code-description`. Never `npm run dev`: `.env.local` points at production.

```bash
npm test && npx tsc --noEmit && npm run lint && npm run test:builds
npm run test:db && npm run test:api && npm run test:e2e && npm run test:pathb-undo        # Rhino replay
npm run test:standalone:db  -- customer-a    # and customer-b; the same with :api and :e2e
npm run test:view-upgrade                    # both customers; also product-upgrade, integrity, access-ledger
npm run test:integration && npm run test:equivalence && npm run test:prereq && npm run test:later-migrations
```

Only the suites of this phase: `bash tests/db/run.sh --load`, then `npx playwright test tests/e2e/inventory-view.spec.ts`. The red
result of §2: load `f6c8d93` in a separate checkout and run the new `view-denial.sql` on it.

These runs used a copy of the working tree with its own project names and ports, so that the test databases of other work on this
computer were not touched.

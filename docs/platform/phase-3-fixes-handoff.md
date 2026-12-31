# Phase 3 fixes handoff: cancelling an import, and what is offered again after a refusal

For the owner, the Platform and the next agent. Written on 2026-12-28, on the working tree of `main` `7279eea` with
the changes of 3A, 3B and 3C, and merged with them in one pull request. **Rhino production has both migrations since 2026-12-28**,
applied before the merge at the owner's request. No standalone customer has any of it yet: what is missing for that is in §9.

## 1. What was wrong, and what is true now

| | Before | Now |
|---|---|---|
| **"Cancelar"** in the review | Only the screen forgot it. Whoever kept its id and digest could confirm it for up to 30 minutes: HTTP 200, products inserted | The database withdraws it. Confirming it answers 409 `preview_unavailable`, with no change to products or to the change record. The screen says "Se canceló la revisión" only after the server says so |
| **An import refused with 403** | Stayed in the tab as "sin respuesta". When the permission came back, **"Comprobar"** executed it | Forgotten at once: nothing is offered. The person reviews the file and confirms again |
| **Expired reviews** | Stayed stored until somebody reviewed another file | An operator schedules a clean-up in the database itself (§5) |

The report of 3C said that nobody could confirm a cancelled review. That was false and is corrected there.

### Evidence, before and after

Three browser tests of `tests/e2e/product-import.spec.ts` on customer B, run on the code of 3C and then on this one:

| Test | Before the fix | After |
|---|---|---|
| "a cancelled review cannot be confirmed afterwards, not even by who kept its answer" | FAIL: expected `[409, 'preview_unavailable']`, received `[200, undefined]` | pass |
| "an import that was refused is not offered again when the permission comes back" | FAIL: entries in `sessionStorage` expected 0, received 1 | pass |
| "losing the permission or the session takes the review away and imports nothing", without the `sessionStorage.clear()` that hid the defect | FAIL: the page offered the refused import instead of the file | pass |

A demonstration on the old code went to the end: refused with 403, 0 products and 0 records; permission restored,
**"Comprobar"**: 1 product and 1 record.

## 2. Contracts

### Database: `public.discard_stock_product_preview(p_preview_id uuid) → jsonb`

`SECURITY DEFINER`, empty `search_path`, `EXECUTE` for `authenticated` only. It checks, in this order, the installed
product source, the session and `stock.manage.products`, and the permission again once it holds the preview's row.

| Situation | Answer |
|---|---|
| The person's own preview, live, expired or already cancelled | `{"result": "discarded"}`. Its rows are erased; an empty, expired record stays until the next clean-up, so asking again gets the same answer |
| It was already imported by this person | `{"result": "confirmed", "request_id": …, "answer": {result, totals, confirmed_at}}`. Nothing is undone |
| Another person's, unknown, or already cleaned up | `55000`, `preview_unavailable`: the same for the three |
| NULL | `22023`, `invalid_request` |
| Without the permission, denied, or signed out | `42501` |
| Rhino products (the Rhino database, or a module installation with the `rhino` source) | `55000`, `unsupported`, administrators included |

**Against a confirmation of the same preview**, both wait on its row. Discarded first: the confirmation gets
`preview_unavailable`. Confirmed first: discarding answers `confirmed`. A confirmation that fails and rolls back leaves
the preview, and discarding then works. It takes no lock on `stock_products`, so it waits for nobody else.

Only in standalone installations, closed to every role of the API: `private.stock_product_admin_discard(uuid)`;
`private.stock_purge_product_previews(p_limit integer DEFAULT 500) → integer` (§5); the partial index
`private.stock_product_changes_preview_idx`.

### Route: `POST /api/products/import/discard`

JSON `{actor_id, preview_id}`, the person's own session, `Cache-Control: private, no-store`.

| Situation | Answer |
|---|---|
| Cancelled now or before | 200 `{result: 'discarded'}` |
| Already imported | 200 `{result: 'confirmed', receipt}`; `receipt` is what the confirmation answered, with its folio |
| Expired and cleaned up, unknown, or another person's | 409 `preview_unavailable`, "Esa revisión ya había vencido o ya no existía. No se importó nada con ella." |
| Not a UUID, or not JSON | 400 `invalid_request` |
| No permission / Rhino products | 403 `forbidden` / 403 `unsupported` |
| Another account in the browser / another origin | 409 `session_changed` / 403 `cross_origin` |
| Signed out | 401 JSON, or 307 to the sign-in page |
| Failure, or a standalone database without the new migration | 500 `failed`, "No se pudo cancelar" |

The other routes did not change.

### In the browser

- **Closing the question** tells the server nothing and returns to the same review, which can still be imported.
  **Stopping an upload** is still something else: it only stops waiting.
- **A lost answer to "Cancelar"**: "No sabemos si la revisión se canceló", without the import button, with **"Cancelar otra
  vez"** and **"Salir sin cancelar"**, and the time at which it expires alone.
- **What each answer to a confirmation means** is decided in one place, `afterAnswer` in
  `src/app/lib/products/import/pending.ts`:

| Answer | First delivery | After a delivery without an answer |
|---|---|---|
| Imported | receipt; forgotten | the first receipt; forgotten |
| No answer, 5xx, or an answer that is not this app's | kept, same request id | kept, same request id |
| `preview_unavailable`, `_mismatch`, `_stale`, `request_reused` | forgotten | forgotten: the database looked for the earlier answer first |
| Permission or session refused, sign-in page | **forgotten before the screen locks** | kept and marked: it is **never confirmed again** |

- A marked import has only **"Comprobar"**, which calls the new route: if it had been imported, its original receipt; if not,
  it is withdrawn and the file is reviewed again. It writes no product either way.
- An unmarked one has **"Comprobar"** (as before: asks again with the same request id, and imports it if it had never
  arrived) and **"Cancelar la importación"**, which replaces "Olvidarla". That one only hid the question.

## 3. Migrations

| Order | File | SHA-256 |
|---|---|---|
| 1 | `supabase/migrations/20261227000001_stock_product_admin.sql` | `3bb8170901ae50fa50ff3922b49df4114b14d8b47ba9951f202d1f4c439f4687` |
| 2 | `supabase/migrations/20261228000001_stock_product_preview_discard.sql` | `79a4cf615cb15abf28cc583ead46307e3392aa97d4dc245f405b7d815b27aa3d` |

**These are the hashes to pin.** They include the note "applied in Rhino production on 2026-12-28" in each header, written after
applying them. The SQL that ran in production and in the complete run of §6 is the same without that note:
`62fd645f0737dbba0c8cc052b9d35f5921a88eb5d477364fd479454cbe37ea25` and `a6ada9db48b51f1b2087402caa779d4aae9fbdc8d9b26bdbef60da9d509b0fe2`.
Do not edit the files again: the first installation of the module that applies them freezes them.

- The second one refuses to run without the first. Each goes in its own transaction with its row in both ledgers.
- If the second fails, the first stays, complete and usable, and the previous files still pass `verify`. Running `install`
  again applies only what is missing.
- **A review that is open during the upgrade must be made again**: it answers `preview_stale`, because the digest includes
  the date of the installation's record. It can be cancelled. Imports already done, their answers and the change record are
  not touched.
- Not edited: the first migration, the baseline, both adapters, `register.sql`, the installer, any ledger row.

## 4. Catalog differences

| | After 3A | Now | Added |
|---|---|---|---|
| `expected/catalog-rhino.txt` | 241 facts | 243 | the public function and its grant |
| `expected/catalog-standalone.txt` | 309 facts | 314 | the same two; two private functions; one index |
| The Rhino database (replay) | 235 facts | 237 | the public function and its grant |

Nothing was changed or removed. Permissions and default grants are the same: 9 and 28 standalone, 8 and 26 rhino. No
role of the API gained access to a table.

## 5. Cleanup

What it deletes: previews that expired or were cancelled. Never a live one, an answered request, a product or a record of
changes. An installation without it works and is no less safe: an expired preview cannot be confirmed, and the next
review deletes them. What is lost is only that the rows of an abandoned file may stay in a private table for as long as nobody
imports.

| | |
|---|---|
| **Trigger** | `pg_cron`, inside the customer's database: job `stock-preview-cleanup`. It needs no app, no visit and no API key |
| **Interval** | Every 10 minutes: a preview lives 30, so its rows are gone at most about 40 minutes after the review |
| **Bound** | 500 per run, oldest first; `stock_purge_product_previews(n)` accepts 1 to 10,000. It skips rows in use |
| **Who sets it up** | An operator, once per standalone installation, after `verify`, as the owner of the database objects (`postgres`) |
| **Permissions** | It runs as that owner. No role of the API can call the function or see the schema `cron` |

```bash
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/module/maintenance/preview-cleanup.sql
```

Before Stock is shown to people, its first run must have succeeded: [Activation readiness](../deployment/activation-readiness.md#the-clean-up-of-import-reviews).

It enables the extension `pg_cron` when it is not there, which is why the installer does not do it. Running it again leaves one
job, and does not turn on one that is off (remove it first). It refuses, without changing anything, where there is nothing to clean (Rhino products, or the migration missing).
Without `pg_cron`, any scheduler that connects as the owner can run this instead:

```bash
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -c 'SELECT private.stock_purge_product_previews()'
```

**Is it working?** The first should be 0; the second shows the last runs:

```sql
SELECT count(*) FROM private.stock_product_previews WHERE expires_at < now() - interval '1 hour';
SELECT status, return_message, start_time FROM cron.job_run_details ORDER BY runid DESC LIMIT 5;
```

**Recovery.** A failed run changes nothing and the next one catches up. If there are many overdue, call the function with
10000 until it returns 0. If the job is missing (a restored or moved database), run the file again. To stop it:
`SELECT cron.unschedule('stock-preview-cleanup');`. `pg_cron` keeps the history of its runs, about 144 rows a day, and does not
delete it: whoever operates the fleet should decide for how long.

**Tried** on an idle customer B (`tests/standalone/preview-cleanup.sh`, part of `test:standalone:db`): 40 expired previews and a cancelled
one, nobody using the app. The file was run twice and left one job. The database deleted the 41 by itself; the live preview,
the products, the answers and the record stayed, and the live one could still be imported. The function was then made to
fail: the run was recorded as failed, the overdue ones were counted, and it caught up when repaired. With `pg_cron` installed, `verify`,
`drift` and `security` still pass. The test shortens the interval to one second; the 10 minutes themselves were not waited for.

## 6. Commands and totals

Everything ran on the final files, in a copy of this tree without `.env*` files, on three disposable Supabase projects made for it
(`rhino-stock-test-p3f`, `rhino-stock-1b-p3f-customer-a`, `-b`; ports 5945x, 5981x, 5982x), with synthetic data. Suites that
share a database ran one after another. One run of 27 minutes; the SHA-256 of the 323 files of code, tests, scripts, SQL and templates,
taken when it started, are the ones that were merged, except for the note in the header of the two migrations (§3): after it, `npm test`, lint,
types, the builds, the three database suites, the three undos and both upgrade suites passed again Next.js 16.5.3, Node.js 26.8.1, Supabase CLI 3.0.0, psql 18.6, Chrome 159; Access
`9a96531`, Rhino Code `27254d7`.

| Command | Passed | Failed | Skipped |
|---|---|---|---|
| `npm test` | 255 | 0 | 0 |
| `npm run lint`, `npx tsc --noEmit` | clean | | |
| `npm run test:builds` | 9 of 9 builds | 0 | 0 |
| `npm run test:db` (Rhino replay) | all checks | 0 | 0 |
| `npm run test:api` (Rhino replay) | 52 | 0 | 1 |
| `npm run test:e2e` (Rhino replay) | 131 | 0 | 0 |
| `npm run test:standalone:db -- customer-a` | all checks | 0 | 0 |
| `npm run test:standalone:api -- customer-a` | 53 | 0 | 0 |
| `npm run test:standalone:e2e -- customer-a` | 131 | 0 | 0 |
| `npm run test:standalone:db -- customer-b` (SQL, 16 races and 3 that must not wait, 5 direct RPC tests, scheduled clean-up) | all checks | 0 | 0 |
| `npm run test:standalone:api -- customer-b` | 86 | 0 | 0 |
| `npm run test:standalone:e2e -- customer-b` | 169 | 0 | 0 |
| `npm run test:integration` | 12 + 4 in the browser + 6, network guard | 0 | 0 |
| `npm run test:equivalence` | equivalence, drift, determinism | 0 | 0 |
| `npm run test:security -- customer-a`, `-- customer-b` | both | 0 | 0 |
| `npm run test:prereq` | all cases | 0 | 0 |
| `npm run test:later-migrations` | all cases | 0 | 0 |
| `npm run test:pathb-undo` | 3 of 3 undos | 0 | 0 |
| `npm run test:integrity -- customer-a`, `-- customer-b` | 35 and 35 | 0 | 0 |
| `npm run test:access-ledger -- customer-a`, `-- customer-b` | 17 and 17 | 0 | 0 |
| `npm run test:product-upgrade -- customer-a`, `-- customer-b` | 6 and 7 stages | 0 | 0 |

The skip is from before: "a request for another host is refused by a per-customer installation" does not apply to Rhino's
compatibility mode.

**Upgrades covered:** fresh installation; Phase 2 (`7279eea`) to both migrations; the first migration failing, and the second
failing with the first one in use; resuming each; installing again; customized grants and denials kept; both ledgers.

Done once with scripts that are not in the repository:

| Check | Result |
|---|---|
| The genuine files of 3A, saved before this work: installed with their own installer on A and B, used by their own tests, then upgraded | one migration applied; requests, records, previews, products, pieces and grants identical; earlier ledger rows identical; `verify`, `drift`, `security` pass; installing again applies nothing |
| The app of 3C with its own tests on the new database, customer B | API 79; browser 29 (import and catalog) |
| This app on the Rhino replay without either migration | API 52, 1 skipped; browser 26 |
| Production build of B (`next build`, `next start`): products and import | API 36; browser 54, 5 of them screenshots |
| The same build: 14 tests of cancelling, lost answers, refusals and double clicks, 4 times each | 56 |
| The log of that server, searched for codes, names and file names of the files sent | none |

### Failed attempts

- **An older local test database was changed by mistake.** `integrity.sh`, `access-ledger.sh` and `later-migrations.sh` had the ports of the
  standard projects written in them. Run from an isolated copy with other ports, the first one rebuilt the copy's customer A but
  sent its statements to port 59612, which belonged to the project `rhino-stock-1b-customer-a`, already running on this computer. That
  database (synthetic data, Stock of Phase 2) received both Phase 3 migrations, a test function
  (`private.stock_integrity_one`) and test rows in its ledgers, and lost two rows of Stock's own ledger. Its users,
  products, areas, racks and count are still there. The owner
  then approved rebuilding it: `bash tests/standalone/env.sh load customer-a` left it verified, with the usual test data and both migrations.
  Customer B's (59622) was checked and had not been touched. The three suites now ask `env.sh urls`, which refuses any
  address that is not their own project's.
- That run counted 25 of 35 cases as failed, all for this reason. The totals above are from the corrected suites.
- `product_preview_discard.sql` failed the first time for a mistake of the test: one block went on as a signed-in person.
- The first version of the second regression failed for the wrong reason (it waited for a heading). It was rewritten before any fix.
- Two of the new browser tests failed the first time: they pressed the **"Cancelar"** of a file that was still being read, which is another
  button. They now wait for the review. One more tried to press a button that is announced as not available.

## 7. For the Platform

Its repository was only read; it had changes of another agent. Compared with 3A's hand-off §10:

| Input | SHA-256 after 3A → now |
|---|---|
| `supabase/migrations/20261227000001_stock_product_admin.sql` | `62fd645f0737dbba0c8cc052b9d35f5921a88eb5d477364fd479454cbe37ea25` → `3bb8170901ae50fa50ff3922b49df4114b14d8b47ba9951f202d1f4c439f4687` (only the note in its header) |
| `supabase/migrations/20261228000001_stock_product_preview_discard.sql` | **new** → `79a4cf615cb15abf28cc583ead46307e3392aa97d4dc245f405b7d815b27aa3d` |
| `supabase/module/module.json` | `b025abe1564d76bd9939033a0d48be4858afc78a54f32691c3b07fc94d245790` → `a7f00f81b792c73affef2d397a49783c1ed7b3b6da3f9c44e2127c02663e3d83` |
| `supabase/module/checks/verify.sql` | `21c4f6df110a85ab9ad8278495ff3248d11a75b4d6aff877a705897c9b411742` → `cbe9615cb9bbe45df0395b8d0dc5655866fb49d72c18071a9f6bc1c8688ba530` |
| `supabase/module/checks/security.sql` | `e80eed25bfdcd48290bafa8b2c5ed56c02d45275b4a88885147deb638110b7fc` → `f21d16489234f5b6fb90994f04e621103cea5435d95100046dedb54891fe44e0` |
| `supabase/module/expected/catalog-rhino.txt` | `34b1b4b0a42011b358c1e273d0bc65eaa10430f23407f7b88b4061d2683530e1` → `f22e9b40bb1e6535465cec49e85f0922a54be136564d1150589db85470a6db32` |
| `supabase/module/expected/catalog-standalone.txt` | `4853de2499185ebbf1f9e80892eaf28f3b5c308ec3705dd4663e5bb5aa1afaeb` → `b9c0893e36d717b01bee4a8f78fd75fa58725bc8c1cd33389fc4ddbcb478291e` |

`tests/standalone/db/registration.sql` keeps the hash of 3A's table. Files that it may also pin or run (new, or changed since 3A):

| Path | SHA-256 |
|---|---|
| `supabase/module/maintenance/preview-cleanup.sql` | `4cdeafa45c2d3a7502e9fd80388b2953a92967903aa171472c553baac8810dc7` |
| `tests/standalone/db/product_preview_discard.sql` | `cbf9c2f6507a8685fd96f11917e5fed53c5b598473e86c92f2c41b5fa3d6e55a` |
| `tests/db/product_admin_refused.sql` | `3366268948b7980019188c059a8ca0deea5388716614b91f5dd71a7a9ff9a222` |
| `tests/standalone/product-concurrency.sh` | `7a78de34a081d97bc1d79a9e9d6c451127b684c749c706b6585fb471e2f3a03e` |
| `tests/standalone/preview-cleanup.sh` | `ff33545c69e191bdb429f715b6307fc2a293d821c541fb7a53e30bd37218679e` |

- `provides.api` has one more function. **`provides.bySource` was not changed**, because the Platform requires its exact value;
  the clean-up is in a new top-level key, `maintenance.previewCleanup`.
- An installation has one more row in each ledger: 5 instead of 4.
- To review there: the lock and its number of inputs; `src/registry.ts`, whose reviewed list for product administration has the
  version, the file and the seven functions of 3A; the tests and the text that name `20261227000001` as the last migration
  (`tests/deploy.test.ts`, `tests/release-upgrade.ts`, `docs/module-contract.md`); whether its provisioner schedules the
  clean-up; and `tests/e2e/products.ts`, where one journey presses **"Olvidarla"** if it is shown: that button no longer exists.
  Read, not run: this Stock has not been tried with the Platform.

## 8. Changed paths

**New:** `supabase/migrations/20261228000001_stock_product_preview_discard.sql`;
`supabase/module/maintenance/preview-cleanup.sql`; `src/app/api/products/import/discard/route.ts`;
`src/components/products/DeniedImport.tsx`; `tests/standalone/db/product_preview_discard.sql`;
`tests/standalone/preview-cleanup.sh`; `tests/standalone/fixtures/catalog-rhino-before-20261228000001.txt`; this file.

**Changed, app:** `src/app/lib/products/import/pending.ts`, `src/app/lib/products/server.ts`,
`src/app/lib/pieces/client.ts` (says when an answer was not this app's), `src/types/products.ts`,
`src/components/products/{ProductImport,ProductsPage}.tsx`, `src/components/products/useImportConfirm.ts`.

**Changed, module:** `supabase/module/{module.json,checks/verify.sql,checks/security.sql,expected/catalog-rhino.txt,expected/catalog-standalone.txt}`.

**Changed, tests:** `tests/e2e/product-import.spec.ts`; `tests/api/product-import.test.ts`;
`src/app/lib/products/import/pending.test.ts`; `src/app/lib/pieces/client.test.ts`; `tests/db/product_admin_refused.sql`;
`tests/standalone/{env,pathb-undo,product-concurrency,product-upgrade}.sh`;
`tests/standalone/{integrity,access-ledger,later-migrations}.sh` (the database of their own project, §6); `tests/standalone/product-rpc.test.ts`;
`tests/standalone/isolation/isolation.test.ts`.

**Changed, documents:** the reports and hand-offs of 3A, 3B (report) and 3C; `docs/importar-productos.md`; `docs/user-guide.md`;
`README.md`; `.claude/skills/rhino-stock/{SKILL,platform}.md`; `docs/platform/{database-ownership,dependency-matrix,migration-strategy,phase-3-dependencies,product-source-adapters,production-compatibility,security-model,standalone-provisioning}.md`.

The catalog of 3B did not change: its page, routes and tests are as they were.

## 9. Rollout

**The database goes first**, because merging Stock deploys Rhino's app at once.

1. **Done, 2026-12-28.** Rhino production, at the owner's request, with `supabase db query --yes --file`, never `db push`. Its
   Stock catalog, read-only, was the 218 facts expected; 235 after `20261227000001`; 237 after `20261228000001`; each identical to
   the replay. Nobody can call the new functions without signing in, and there are no new tables or permissions. Rhino's users see no
   change.
2. **Done, the same day.** 3A, 3B, 3C and these fixes merged together.
3. **Open.** The Platform reviews and pins the merged revision and the hashes of §3 and §7.
4. **Open.** Each customer: `install` (both migrations), `verify`, `drift`, `security`; then the app; then, standalone only, the
   scheduled clean-up of §5. Before the first one: the owner's decisions of `PHASE-3A-VERIFICATION.md` §8 and
   `PHASE-3C-VERIFICATION.md` §7, which only affect standalone customers, and the template tried in desktop Excel.

In between, nothing breaks: the app of 3C works on the new database (its own tests pass there), and this app on a
standalone database without the second migration administers and imports as usual, and says "No se pudo cancelar" when asked to
cancel.

**Going back.** The app: its previous version; the database can stay. To close product administration without a deployment:
deny `stock.manage.products` in Access. Rhino's database: the `DROP FUNCTION` line in the header of the second migration,
then the ten of the first (`npm run test:pathb-undo` runs both). A customer's database is not undone by hand, because its
ledgers record the files: a newer migration. Going back to the app of 3C brings back both defects.

## 10. Limitations

- **Desktop Excel: not tested.** Neither Excel, Numbers nor LibreOffice is installed here. The import of .xlsx was tested with the
  template and with files written by four libraries. Before release, somebody should save the template in Excel and import it.
- A refusal that this tab never saw cannot be known: if an import has no answer, and the permission is removed and given back
  while the tab does nothing, **"Comprobar"** offers it as usual. It is the person's own request, and expires in 30 minutes.
- Closing the tab, or stopping an upload that the server had already read, leaves a preview that nobody sees. It expires alone and
  is cleaned up.
- After a cleaned-up preview, cancelling cannot tell "expired" from "never existed", on purpose.
- An import that changed nothing leaves no record that leads from its preview to its answer: cancelling it says that the review
  no longer exists, and that nothing was imported with it, which is true.
- `pg_cron` was tried only on the local Supabase image. On a hosted project it may have to be enabled in the dashboard first.
- Only Chrome, on this computer.

## 11. For the next agent

Never edit either migration: a fix is a newer one. The
answer of the server decides what the screen says about cancelling, never the click. Rules about what is asked again live in
`afterAnswer`: change them there, with their table in §2 and `pending.test.ts`.

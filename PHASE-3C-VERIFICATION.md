# Phase 3C verification: importing products from a file

State on 2026-12-27, in the working tree on `main` `7279eea` on top of the uncommitted 3A and 3B changes, itself
**uncommitted**. The author ran everything below on this computer, on disposable local Supabase projects with
synthetic data. No hosted database, production setting, mail, printed label, deployment, publication, commit,
push, pull request or merge. This report does not approve a release; what is open is in §7.

**Correction, 2026-12-28.** This report said that after "Cancelar" nobody could confirm the review. **That was
false.** Only the browser forgot it: its preview stayed valid in the database for up to 30 minutes, and confirming it
with its id and digest answered 200 and inserted the products. The tests of this phase only looked at the screen and at
the catalog right after cancelling, so they did not notice. A second defect was hidden by the permission test, which
cleared `sessionStorage` by hand: an import refused with 403 was offered again when the permission came back, and
**"Comprobar"** executed it. Both have a regression test that failed before the fix, and both are fixed; evidence,
new totals and the new migration are in
[`docs/platform/phase-3-fixes-handoff.md`](docs/platform/phase-3-fixes-handoff.md). The numbers below are those of
2026-12-27, before the fixes; the marked statements were corrected.

Contracts, limits, routes, test identities and rollout:
[`docs/platform/phase-3c-handoff.md`](docs/platform/phase-3c-handoff.md). For operators, in Spanish:
[`docs/importar-productos.md`](docs/importar-productos.md).

**Later, on 2026-12-28:** both Phase 3 migrations were applied in Rhino production at the owner's request, and 3A, 3B, 3C and
the fixes were merged in one pull request (`docs/platform/phase-3-fixes-handoff.md`). This report keeps the state of its date.

## 1. Results

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | 3A and 3B present, their contracts reused; no write per row, no partial import | PASS | one preview and one confirmation per file; 3A's seven pinned files unchanged; missing contract in §7 |
| 2 | "Importar productos", CSV and XLSX templates, one meaning for `active` | PASS | `templates.test.ts`; API and browser template tests; opened by openpyxl, exceljs, SheetJS and macOS Quick Look |
| 3 | Parsed on the server after authorization; original rows; ambiguous or unsafe files refused | PASS | `read.test.ts`; `tests/import/cases.ts` through the real route |
| 4 | Limits before buffering and expanding; no truncation; safe downloads; nothing kept | PASS, one gap (§7) | `limits.test.ts`; API "sizes", "nothing of a file stays"; server log searched (§4) |
| 5 | Upload, preview, confirmation, receipt; counts; cleared fields; blocked by any error; cancel | PASS, except cancel: **it only looked cancelled** (fixed later, see the correction) | `product-import.spec.ts`; `product-import.test.ts` |
| 6 | Everything checked again on confirmation; one request id; lost answers recovered; no repeated writes | PASS, except that a refused import was offered again (fixed later) | the same two files |

## 2. Environment

| Component | Version or revision |
|---|---|
| Stock | `7279eea` plus 3A, 3B and this change |
| Access / Rhino Code (read only, clean) | `9a96531` / `27254d7` |
| Next.js / React / auth-ui / Playwright | 16.5.3 / 19.3.1 / 0.10.2 / 1.66.0 |
| csv-parse / yauzl / sax | 7.0.3 / 3.4.0 / 1.6.1 |
| Node.js / Supabase CLI / psql / Docker / Chrome | 26.8.1 / 3.0.0 / 18.6 / 29.7.1 / 159 |

A copy of this tree without `.env*` files, on three projects of its own (`rhino-stock-test-p3c`,
`rhino-stock-1b-p3c-customer-a`, `-b`, ports 5945x, 5981x, 5982x). It differs from the tree only in the
project name and ports of three `config.toml`.

## 3. Suites, on the final files

| Command | Passed | Failed | Skipped |
|---|---|---|---|
| `npm test` | 252 | 0 | 0 |
| `npx tsc --noEmit`, `npm run lint` | clean | | |
| `npm audit --omit=dev` | 0 vulnerabilities | | |
| `npm run test:builds` | 9 of 9 builds as expected | 0 | 0 |
| `npm run test:db` (Rhino replay) | all checks | 0 | 0 |
| `npm run test:api` (Rhino replay) | 52 | 0 | 1 |
| `npm run test:e2e` (Rhino replay) | 131 | 0 | 0 |
| `npm run test:standalone:db -- customer-a` | all checks | 0 | 0 |
| `npm run test:standalone:api -- customer-a` | 53 | 0 | 0 |
| `npm run test:standalone:e2e -- customer-a` | 131 | 0 | 0 |
| `npm run test:standalone:db -- customer-b` | all checks | 0 | 0 |
| `npm run test:standalone:api -- customer-b` | 79 | 0 | 0 |
| `npm run test:standalone:e2e -- customer-b` | 158 | 0 | 0 |
| `npm run test:integration` | 12 + 4 in the browser + 6, network guard | 0 | 0 |
| Without the migration: `npm run test:api` | 52 | 0 | 1 |
| Without the migration: `playwright test product-import.spec.ts products.spec.ts navigation.spec.ts labels.spec.ts` | 26 | 0 | 0 |
| Production build of B (`next build`, `next start`): API tests of products and import | 29 | 0 | 0 |
| The same build: `product-import`, `products`, `navigation`, screenshots | 42 | 0 | 0 |
| The same build, four tests about lost answers, permission, cancelling and double clicks, 6 times each | 24 | 0 | 0 |

One run of 680 s, plus the first three rows. The Rhino replay, A and B ran at the same time, each with its own
database, port and build directory; what shares a database ran one after another. The SHA-256 of the 316 files of code,
tests, scripts, SQL and templates was taken when the run started and is the same in the tree now.

The skip is from before: "a request for another host is refused by a per-customer installation" does not apply to
Rhino's compatibility mode. "Without the migration" is the replay without `20261227000001`: the app of 3C on the schema
that production should have today (production was not read). Not run again, because 3C has no SQL: `test:equivalence`,
`test:prereq`, `test:later-migrations`, `test:pathb-undo`, `test:product-upgrade`, `test:integrity` and
`test:access-ledger`; their last results are in `PHASE-3A-VERIFICATION.md`.

## 4. What the new tests prove

**Reader** (`src/app/lib/products/import/*.test.ts`): accents, commas, doubled quotes, line breaks inside cells,
the three line endings, blank lines, zeros and 64-character codes arrive exactly; row and line numbers; columns
in any order. 58 files refused whole, each with its reason and a complete message; 11 kinds of cell that
make their row an error, with its address. One byte over the limit is refused before reading when the size is
declared, and at that byte when it is not. A sender that stops, or a file that takes too long, is given up.

**API, customer B** (`tests/api/product-import.test.ts`): both formats give the same preview. Each template is
downloaded, imported, and imported again without one new record or date. New, changed and equal rows in one
file: ids, stored spelling, metadata, products not in the file, pieces and history compared before and after. Every
bad file and bad cell through the real route, the bad one in the last row, with products, change record, requests and
previews unchanged. 2,000,000 bytes accepted and one more refused, declared or not; 1,000 products imported,
1,001 refused; the database's own limit of text. Roles, a grant, a denial, signed out; the permission removed
between preview and confirmation. Another origin, account, person's preview, digest or expired preview;
products changed, or a code taken, in between. Five confirmations at once are one import and one answer; two
people over the same products never leave a mix; a failure on the third of four products undoes the other
three, and the same request finishes later. Imported products are searched and printed at once.

**Browser, customer B** (`tests/e2e/product-import.spec.ts`): from the catalog to the receipt with the keyboard,
CSV at 390 px and XLSX at 1280 px (the file itself is given by the test, not by the system's file window); errors, their
list as a file, the corrected file; unreadable files; cancelling while reviewing, in the review and in the
question (what the screen shows; not whether the server had withdrawn the review); double click; the answer lost and asked again, also after reloading, also when it never arrived; stale and
expired previews reviewed again; a file saved after choosing it; permission lost, another account, return to the
tab. One journey goes from a file to the search, a printed label and its scan into a rack.

**A and the replay:** `/productos/importar` says why it is not there, without a form or templates; both routes answer
403 `unsupported` for all seven roles; nothing is written.

**Isolation:** both formats imported in B do not appear in A; B's preview is worth nothing in A, nor B's routes to
A's session.

**Files of other programs:** `tests/import/files/` has the same products written by exceljs 4.4.0, openpyxl 3.1.5,
SheetJS 0.18.5 and XlsxWriter 3.3.7. All four are read the same. Excel itself was not available.

**Logs:** the server's log of the API and browser tests on the production build was searched for codes, names and
file names of the files sent: none. It has the address of each oversized request, with the id of the user.

**Cost of the worst files** (made for this, not committed): 16 MB of XML in a 20 to 50 KB file took at most
2.1 s; 2 MB CSVs at most 0.3 s. The limit is 5 s.

## 5. Failed attempts

- The macro check refused a good SheetJS file: that program lists types of files that it does not include. Only the
  types of files that are present count now.
- Line numbers were wrong after a Windows line break inside quotes, which `csv-parse` counts twice. They are counted here.
- The first runs of the new API tests failed in 2 and then 13 of 17, all mistakes of the tests: order of capitals, a search that
  goes by the start of the code, and a clean-up that tried to delete products with pieces.
- First browser run of the new file: 4 of 11 failed, all mistakes of the tests (a space, the count of repeated rows, which 3A
  marks from the first one, and a change made before the preview had answered).
- Screenshots showed the browser's own "Choose File" in English, and "Sin código" for a code that was there but
  could not be read. Both changed.
- First run on the production build: the API part ran two files at once on one database, a mistake of the author's
  script. In the browser part, 39 of 40, **a defect of 3B**: pressing "Desactivar" right after saving a name,
  before the list was back, sent the version of the old row, and the person was told that somebody else had
  changed the product. Nothing was overwritten. The rows now follow what was just saved until the new list
  arrives. A new test in `products.spec.ts` covers it. Its first version passed without the fix too, so it proved
  nothing; it now holds the list back, fails without the fix and passes with it.
- The complete run in progress at that moment was stopped, and everything was run again on the corrected code. §3 has
  only that last run.
- The .xlsx template was compressed at first. What a compressor writes depends on its version, so the test that compares
  it could fail on another computer. Its parts are now stored without compression.

## 6. Screenshots

Synthetic data, production build, in `docs/platform/phase-3c/`: `telefono-{elegir,errores,revision,confirmar,recibo}.png`,
`escritorio-{elegir,errores,revision,revision-oscuro}.png`.

## 7. Open decisions and limitations

**For the owner, before release:**

1. The three decisions of `PHASE-3A-VERIFICATION.md` §8, still open.
2. A blank `name` or `barcode` clears what the product has, as the specification proposes. The review shows it in red
   and the question counts it. The alternative, "blank leaves it as it is", would need another way to clear.
3. **Discarding a preview.** Closed on 2026-12-28 by `20261228000001_stock_product_preview_discard.sql`. When this report
   was written 3A had no function for it, so "Cancelar" withdrew nothing: the preview could still be confirmed until it
   expired, and its rows stayed in a private table until somebody made another one.

**Choices made here** (easy to change): only `sí`, `si` and `no`; one sheet, and nothing hidden; "Folio" is the request id;
no way to undo an import except importing the earlier values.

**Limitations:**

- Not tried: Excel, Numbers, LibreOffice or Google Sheets themselves, Safari, a real phone, a screen reader, a hosted
  project. Before release, open the template in Excel, save it and import it.
- An .xlsx with a harmless link or a hidden helper sheet is refused; the person must copy the products to the template.
- After a lost answer, closing the tab loses the question. Reviewing the same file again tells whether it was done.
- Nothing limits how many files a person with the permission sends, beyond the limits of each one.
- The folio leads to the record of changes only for the owner of the database: no screen reads it.
- `proxyClientMaxBodySize` is marked experimental by Next.js. Without it the proxy would hold up to 10 MB of a request
  instead of 3 MB; the limit of 2 MB does not depend on it.

## 8. Changed paths

New: `src/app/productos/importar/page.tsx`; `src/app/api/products/import/{preview,confirm}/route.ts`;
`src/app/lib/products/import/{csv,describe,limits,pending,problems,read,review,server,table,xlsx}.ts` and
`{describe,limits,pending,read,review,templates}.test.ts`; `src/components/products/{ImportReview,ProductImport,ProductsPage,SessionGate}.tsx`,
`useImportConfirm.ts`; `public/plantillas/importar-productos.{csv,xlsx}`; `scripts/{import-templates,xlsx-writer}.ts`;
`tests/import/cases.ts`, `tests/import/files/*.xlsx`; `tests/api/product-import.test.ts`; `tests/e2e/product-import.spec.ts`;
`docs/importar-productos.md`; `docs/platform/phase-3c-handoff.md`; `docs/platform/phase-3c/*.png`; this file.

Changed, committed files: `package.json`, `package-lock.json`, `next.config.ts`, `src/app/lib/pieces/client.ts` (`sendFile`, a
cancel signal), `tests/e2e/navigation.spec.ts`, `tests/standalone/isolation/isolation.test.ts`, `README.md`, `docs/user-guide.md`,
`.claude/skills/rhino-stock/{SKILL,platform}.md`,
`docs/platform/{dependency-matrix,phase-3-dependencies,production-compatibility,security-model}.md`.

Changed, files of 3B: `src/types/products.ts`; `src/app/lib/products/{client,errors,server}.ts`, `{client,errors}.test.ts`;
`src/app/productos/page.tsx`; `src/components/products/{ProductCatalog,ProductText}.tsx`; `tests/e2e/products.spec.ts`.

Not touched by 3C: SQL, `supabase/module/`, the installer, `GET /api/inventory/search`, `labels.ts`, `label-lists.ts`,
`movements.ts`, the reports and hand-offs of 3A and 3B, the sibling repositories, any `.env*` file.

## 9. Rollout and rollback

Migration live on Rhino first, then merge 3A, 3B and 3C (which deploys), then the Platform pins and upgrades customers.
Back: the previous app version, or deny `stock.manage.products` in Access without a deployment. Details: hand-off, §8.

## 10. For the next agent

Start with `docs/platform/phase-3c-handoff.md` §8 and §9. Nothing is committed: keep the three phases together. Do not edit
the 3A migration if any database has applied it. The next useful steps are the owner's decisions of §7, the check with real
Excel, and Platform's review of its pins.

# Phase 3C handoff: importing products from a file

For the Platform and for the next agent. What was run and what is open: `PHASE-3C-VERIFICATION.md`. The
database contract is 3A's ([hand-off](phase-3a-handoff.md)), the screens and shared helpers are 3B's
([hand-off](phase-3b-handoff.md)); 3C changed neither, and no SQL. This text was
written before it was committed. Rhino production has both migrations since 2026-12-28, and the code was merged that day in one pull request with 3A, 3B,
3C and the fixes: [Phase 3 fixes](phase-3-fixes-handoff.md).

**Corrected on 2026-12-28.** This text said that nobody could confirm a review after "Cancelar". That was false: only the
screen forgot it, and whoever kept its id and digest could still import it for 30 minutes. It also offered again an
import that the server had refused. Both are fixed, with one more migration and one more route:
[Phase 3 fixes](phase-3-fixes-handoff.md). The sections below describe the result.

Instructions for operators, in Spanish: [`docs/importar-productos.md`](../importar-productos.md).

## 1. What there is

| Path | What |
|---|---|
| `src/app/productos/importar/page.tsx` | The page; link "Importar productos" in the catalog |
| `src/app/api/products/import/{preview,confirm,discard}/route.ts` | The three routes (§3) |
| `src/app/lib/products/import/server.ts` | `answerImportPreview`: session, origin, permission, upload, reader, database |
| `.../import/read.ts` | `readProductFile(format, bytes, maxRows)` → rows, or throws `FileProblem` |
| `.../import/csv.ts`, `xlsx.ts`, `table.ts` | The two readers, and what both share: headers, blank rows, `active`, cell problems |
| `.../import/limits.ts`, `problems.ts` | What reading may cost; every refusal of a whole file and its Spanish text |
| `.../import/review.ts` | The database's preview in rows of the file |
| `.../import/describe.ts`, `pending.ts` | Texts, the downloadable list of errors; the confirmation without an answer, and what each answer means for it |
| `src/components/products/{ProductImport,ImportReview,DeniedImport}.tsx`, `useImportConfirm.ts` | The screen |
| `src/components/products/{ProductsPage,SessionGate}.tsx` | The guard and the "whose session is it" part, now shared by both pages |
| `public/plantillas/importar-productos.{csv,xlsx}` | The templates (§2) |
| `scripts/import-templates.ts`, `scripts/xlsx-writer.ts` | What writes them: `node scripts/import-templates.ts`. Not part of the app |
| `tests/import/cases.ts`, `tests/import/files/*.xlsx` | Bad files with the refusal each must get; four good workbooks written by exceljs, openpyxl, SheetJS and XlsxWriter |

## 2. File contract

One header row and `sku,name,barcode,active`: exactly those four, in any order, capitals and outer spaces
ignored. An unknown, missing or repeated header refuses the file.

| Column | Rule |
|---|---|
| `sku` | Text, 1–64. Matched to the catalog trimmed and case-insensitively, by the database. `000123` is not `123` |
| `name` | Text, 0–300. Blank **clears** it |
| `barcode` | Text, 1–64, unique. Blank **clears** it |
| `active` | `sí`, `si` → true; `no` → false; any capitals, outer spaces ignored. Blank or anything else (`1`, `true`, `activo`, an Excel TRUE) is an error of that row |

Products that are not in the file do not change. Lengths, characters, duplicates and conflicts are judged by
`preview_stock_product_batch`, never by the reader.

**CSV:** UTF-8, with or without a byte order mark; commas; RFC 4180 quotes, line breaks inside them included;
CRLF, LF or CR. Refused: other encodings, semicolons or tabs, stray or unclosed quotes. A row with another number
of cells, damaged accents (`Ã©`, U+FFFD), a value that starts with `=`, or a code such as `7.5E+12` is an error of
that row.

**XLSX:** one visible sheet with products; a sheet named `Instrucciones` may be beside it. Refused whole:
formulas (also with a stored result, also in the instructions), macros, links, external data, embedded files,
hidden sheets, hidden or filtered rows and columns **with data**, merged cells, `.xls`, passwords, templates and
binary workbooks. A number, date, TRUE/FALSE or `#N/A` cell is an error of its row with its address: the text
it had cannot be known, and is never guessed. Cells are read, never evaluated; links are never followed.

The row number is the one a spreadsheet shows, blank rows counted; for a CSV with line breaks inside cells the
line of the text is given too.

### Templates

| Served at (signed in) | File | SHA-256 |
|---|---|---|
| `/plantillas/importar-productos.csv` | `public/plantillas/importar-productos.csv` | `23786d33593c8611f88cc531fb5ffffcec7e6260db135987eb8f6a25908a6efe` |
| `/plantillas/importar-productos.xlsx` | `public/plantillas/importar-productos.xlsx` | `3a5798d8e8e20b807b21caa0ff3b0c62a18c015c97882bf35cf23ceb5f73a9f2` |

Both have the same three synthetic products: `000123`, `123` and `EJEMPLO-A`. **Importing a template as it is
changes a product called `000123` or `123`** if the customer has one: the instructions say to delete the examples, and the
preview shows it.

## 3. Routes

JSON, `Cache-Control: private, no-store`, the person's own session, no service-role key.

| Route | Request | Answer |
|---|---|---|
| `POST /api/products/import/preview?actor_id=<uuid>&format=csv\|xlsx` | The file itself as the body (no form; its name is not sent) | 200 `{valid, totals, rows[], preview_id, digest, expires_at}`. With errors, `valid: false` and the last three null |
| `POST /api/products/import/confirm` | JSON `{actor_id, request_id, preview_id, digest}` | 200 `{result: 'applied' \| 'unchanged', reference, totals, confirmed_at}`. `reference` is the request id |

| `POST /api/products/import/discard` | JSON `{actor_id, preview_id}` | 200 `{result: 'discarded'}`, or `{result: 'confirmed', receipt}` if it was imported before; `receipt` is the answer of that confirmation |

`rows[]`: `{row, line?, action, sku, before, after, changes, errors[]}`. `totals.rows` = `create` + `update` +
`unchanged` + `invalid`; `activate`, `deactivate`, `clear_name` and `clear_barcode` count products already in
`update`.

| Situation | Answer |
|---|---|
| Signed out | 401 JSON or 307 to the sign-in page |
| No permission, denied, or removed between preview and confirmation | 403 `forbidden` |
| Rhino source (administrators included), or Rhino without the migration | 403 `unsupported` |
| Another account in the browser | 409 `session_changed` |
| Another origin | 403 `cross_origin` |
| A file that cannot be read | 400 `invalid_file`, 413 if too big; `problem` says which of the `FileProblemCode`s |
| Expired, cancelled, already used, another person's, or five newer ones | 409 `preview_unavailable` |
| Digest of other rows | 409 `preview_mismatch` |
| A product, code or barcode changed since the preview | 409 `preview_stale` |
| A request id used for something else | 409 `request_reused` |
| The same confirmation again | 200, the first answer |
| Failure inside the database | 500 `failed`, nothing written; the same request can be repeated |

## 4. Limits

| What | Limit | Where |
|---|---|---|
| File | 2,000,000 bytes (`max_bytes`) | Browser; `Content-Length`; counted while receiving, before buffering more |
| Products | 1,000 (`max_rows`) | Reader and database |
| Text of all products | 2,000,000 bytes as JSON | Database |
| Previews | 30 minutes, the last 5 of a person | Database |
| Decompressed .xlsx / files in it | 16,000,000 bytes / 300, each held to its declared size | `READ_LIMITS` |
| Lines, blank ones included | 10,000 | `READ_LIMITS` |
| Characters of a cell / bytes of a CSV record | 1,000 / 20,000 | `READ_LIMITS` |
| Receiving / reading / the function | 20 s / 5 s / 40 s | `READ_LIMITS`, `maxDuration` |
| Body the proxy may hold | 3,000,000 bytes, was 10 MB | `next.config.ts`, `proxyClientMaxBodySize` (marked experimental by Next.js) |

Over a limit is a refusal, never a shorter import. The first four come from
`stock_product_admin_capabilities()`: change them only there.

## 5. Dependencies

`package.json` and `package-lock.json` gain six packages and change none. Exact versions, no install scripts,
`npm audit` clean on 2026-12-27.

| Package | For | Why this one |
|---|---|---|
| `csv-parse` 7.0.3 (MIT) | CSV | Maintained, no dependencies, strict about quotes, reports errors instead of repairing |
| `yauzl` 3.4.0 (MIT), with `pend` 1.2.0 | The zip of an .xlsx | Reads the directory first and stops a file that grows past its declared size |
| `sax` 1.6.1 (BlueOak-1.0.0) | Its XML | Streams; refuses undefined entities. 2.0 was days old, so not chosen |
| `@types/yauzl` 3.4.0, `@types/sax` 1.2.7 | Types | Development only |

Not used: `xlsx` 0.18.5, the last on npm (open high-severity advisories), `exceljs` 4.4.0 (not
maintained since 2024, advisories in what it needs), `read-excel-file` (hides formulas and numbers, which must
be refused here).

## 6. Test identities and commands

Synthetic, local databases only: `<role>@example.test`, password in `tests/db/seed.sql`.

| Identity | Standalone (B) | Rhino source (A, replay) |
|---|---|---|
| `super_admin`, `admin` | may import | 403 `unsupported` |
| `editor`, `quality_assurance`, `approver`, `viewer`, `norole` | 403 `forbidden` | 403 `unsupported` |
| `viewer` with `stock.manage.products` granted | may import; still cannot print, scan or count | 403 `unsupported` |
| `super_admin` with it denied | 403 `forbidden` | 403 `unsupported` |
| Signed out | 401 or 307 | the same |

```bash
npm test                                          # reader, texts, templates: no services
npm run lint && npx tsc --noEmit
npm run test:builds
npm run test:standalone:db  -- customer-a         # and customer-b
npm run test:standalone:api -- customer-b         # and customer-a
npm run test:standalone:e2e -- customer-b         # and customer-a
npm run test:integration                          # A and B at once: not together with their lanes
npm run test:db && npm run test:api && npm run test:e2e   # Rhino replay
```

The import alone, with customer B loaded and served (`bash tests/standalone/env.sh load customer-b`, then `serve`):

```bash
STOCK_STACK_DIR=tests/standalone/customer-b node --test tests/api/product-import.test.ts
```

## 7. For 3A and the Platform

- The contract that was missing, discarding a preview, exists since `20261228000001`, with a clean-up that an operator
  schedules: [Phase 3 fixes](phase-3-fixes-handoff.md), which also has the hashes the Platform must review now.
- Nothing pinned changed in 3C itself: no migration, `supabase/module/` file, `labels.ts`, `label-lists.ts` or
  `movements.ts`.
- No new setting. The new dependencies are the only change to a build.

## 8. Phase 3 as a whole

| Part | What it adds | SQL | Dependencies |
|---|---|---|---|
| 3A | Migration `20261227000001`: seven functions, three private tables and `stock.manage.products` (standalone); on Rhino, functions that refuse | yes | no |
| 3B | `/productos`, `/api/products`, `canManageProducts` | no | no |
| 3C | `/productos/importar`, `/api/products/import`, templates | no | `csv-parse`, `yauzl`, `sax` |
| Fixes | Migration `20261228000001`; `/api/products/import/discard`; "Cancelar" and recovery | yes | no |

One working tree on `7279eea`; all of it is meant to merge together.

**Before release**

1. The owner settles the open decisions of `PHASE-3A-VERIFICATION.md` §8 and `PHASE-3C-VERIFICATION.md` §7.
2. Both migrations are live in Rhino production, applied by hand by the owner in order, before the app merges (merging
   deploys it). Steps: [Phase 3 fixes](phase-3-fixes-handoff.md), "Rollout".
3. The Platform pins the merged revision and refreshes its lock, then upgrades customers: database first, then the app.

**Rollback.** Go back to the previous app version; the database stays and nothing else depends on it. To close it for
a person or everybody without deploying, deny or remove `stock.manage.products` in Access: it takes effect at the next
request. Imported products stay; `private.stock_product_changes` has the values before and after of every change, by
`request_id` (the folio).

## 9. Rules to keep

- One preview and one confirmation for a file. Never one write per row, never part of a file.
- The reader decides only whether it can tell what a cell says. Rules about products belong to the database. What
  cannot be read is sent as `0`, which the database never accepts: a reader's problem can never be confirmed.
- No value of a file, and no message of a parser, in a log: codes only.
- The file and its review live in React state. `sessionStorage` holds only the ids of a confirmation without an
  answer, for its own person.
- "Cancelado" is said only after the server says it. A definite refusal of the first delivery forgets the
  confirmation; a refusal after an uncertain one never sends it again (`afterAnswer` in `pending.ts`).
- Text for a spreadsheet goes through `csvCell`.
- After changing the texts or limits of the templates: `node scripts/import-templates.ts`. A test compares them.

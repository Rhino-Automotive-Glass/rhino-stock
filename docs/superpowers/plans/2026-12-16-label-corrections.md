# Label lists and product corrections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Etiquetas shows free and assigned labels side by side. A label's product can be corrected from the label, from its page, and at the rack while scanning in.

**Architecture:** One new SECURITY DEFINER function, `correct_stock_piece_product`, records a `corrected` event with the products before and after. One API route calls it. Etiquetas becomes a server page that lists `printed` and `in_rack` labels grouped by product, searched by `?q=`. A client label window offers reprint, correct and cancel. Registrar's scan question gets a third answer that corrects the label first, then adds it through the existing scan queue.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4, Supabase Postgres (plpgsql), Playwright, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-16-label-corrections-design.md`

## Global Constraints

- The user applies migrations by hand in the Supabase SQL editor. Never run `supabase db push`. Production data: read-only queries only.
- Correcting needs `stock.print.labels` (super_admin, admin, editor), and so do printing and the Etiquetas page. The browser can never write `stock_pieces` directly: functions only.
- Correctable statuses: `printed` and `in_rack`. Sold, broken and cancelled labels are refused.
- UI copy is Spanish, "tú", product name "Primeko Stock". Reuse the classes `.card .btn .btn-primary .btn-md .input-base`, `EtiquetadoSearch`, `ErrorMessage`, `postJson`.
- Any repeated request (double tap, retry) is the same correction: the client makes one `scan_id` per (piece, product) and the function answers a known `scan_id` like the first time.
- Commands: `npm test`, `bash tests/db/run.sh`, `npm run test:api`, `bash tests/db/run.sh --load && npx playwright test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.

## Review Focus

1. Corrected to the same product: nothing changes, and no event is written. Pinned in Task 1.
2. Corrected to an archived or unknown product: refused, the piece unchanged. Pinned in Tasks 1 and 2.
3. Search typed as `123`, `000123`, ` rq0000 `: finds the label or product, even outside the loaded rows. Pinned in Tasks 3 and 4.
4. The scan question shows only the number (product lookup too slow): "Es otro producto" still works. Pinned in Task 6.
5. Double tap on "Corregir": one `corrected` event. Pinned in Task 2.

## Rulings made while planning

- **At the rack, correcting and adding are two requests, not one.** First `POST /api/labels/[id]/correct`; once it succeeds, the existing `getQueue().add(pieceId, rack)`. This keeps the queue's retry, "No guardado" and sounds, and both steps are repeat-safe. The API therefore takes no `rack`. If wrong: a correction may be saved while the add still waits in the queue, which the list shows as unsaved.
- **The test seed gets a second active product**, `10000000-0000-4000-8000-000000000003` = `RS00170GT` "Parabrisas de prueba", needed to test corrections. `stubProductSearch` returns both products.

---

### Task 1: Database: correcting a label's product

**Files:**
- Create: `supabase/migrations/20261216000001_correct_stock_labels.sql`
- Create: `tests/db/label_corrections.sql`
- Modify: `tests/db/seed.sql` (second active product), `tests/db/run.sh` (load the migration after `racks_after.sql`, run the new test file)

**Interfaces:**
- Produces: `public.correct_stock_piece_product(p_piece_id bigint, p_product_code_id uuid, p_scan_id uuid) RETURNS jsonb`, which returns `{result: 'corrected'|'unchanged'|'unknown'|'not_correctable', piece: stock_pieces row as json | null}`. Raises `P0002 'Product not found'` for a missing or archived product, `42501` without the permission, and `22023` for a null `p_scan_id` or `p_product_code_id`.
- Produces: `stock_piece_events.action` allows `'corrected'`; new nullable columns `etiquetado_antes text`, `etiquetado text`.

- [ ] **Step 1: Write `tests/db/label_corrections.sql`** (same style as `stock_pieces.sql`: `BEGIN`, `\ir helpers.sql`, `pg_temp.eq`, `pg_temp.fails`, `ROLLBACK`). Assertions:
  - super_admin, admin, editor each print one RQ00003GT label and correct it to product `…0003`: result `corrected`; the piece reads `etiquetado = 'RS00170GT'` and `product_code_id = '…0003'`; `history` = `printed,corrected`; the event has `etiquetado_antes = 'RQ00003GT'`, `etiquetado = 'RS00170GT'`, `actor = '<role>@example.test'`.
  - The same `scan_id` sent again returns `corrected` and writes no second event.
  - A piece in a rack (`scan_stock_piece_in` to `A14`) can be corrected; its status and rack stay `in_rack@A14`, and `stock_piece_counts` now counts it under RS00170GT.
  - Correcting to the same product returns `unchanged` and writes no event.
  - Sold, broken and cancelled pieces return `not_correctable`, unchanged.
  - Unknown piece id `999999999` returns `unknown`.
  - Archived product `…0002` and a random uuid fail with `P0002`, and the piece is unchanged.
  - quality_assurance, approver, viewer, norole and anon fail with `42501`.
  - `authenticated` still cannot `UPDATE public.stock_pieces` directly (fails `42501`).
- [ ] **Step 2: Run** `bash tests/db/run.sh`. Expected: FAIL, the function does not exist.
- [ ] **Step 3: Write the migration.** It alters the CHECK constraint on `stock_piece_events.action` (drop and re-add with `'corrected'`) and adds the two columns. The function body follows `scan_stock_piece_in`'s shape: `private.stock_actor('print', 'labels')`, `SELECT … FOR UPDATE`, a known `(piece_id, scan_id)` event answers `corrected`, the product lookup is the same query as `print_stock_labels`, then the update and the event. It ends with `REVOKE ALL … FROM PUBLIC, anon, service_role; GRANT EXECUTE … TO authenticated`. A header comment says: applied by hand, after `20261214000001`.
- [ ] **Step 4: Run** `bash tests/db/run.sh`. Expected: `[test-db] All database checks passed.`
- [ ] **Step 5: Commit** `feat(db): correct the product of a label`.

### Task 2: API `POST /api/labels/[id]/correct`

**Files:**
- Create: `src/app/api/labels/[id]/correct/route.ts`
- Test: `tests/api/labels.test.ts` (append a `describe` for corrections); `tests/api/session.ts` gains `OTHER_PRODUCT = { id: '10000000-0000-4000-8000-000000000003', code: 'RS00170GT' }`

**Interfaces:**
- Consumes: Task 1's function.
- Produces: body `{product_code_id: uuid, scan_id: uuid}`. Responses: `200 {piece: StockPiece, result: 'corrected'|'unchanged'}`; 400 `'Elige un producto de la lista'` (bad product id), 400 `'Datos no válidos'` (bad scan_id); 404 `'Esta etiqueta no existe'`; 404 `'El producto no existe o está archivado'`; 409 `'Esta etiqueta ya salió del stock o está cancelada, no se puede corregir'`; 401 signed out; 403 without `canPrint`.

- [ ] **Step 1: Write the tests:**
  - editor corrects a printed label → 200, `piece.etiquetado === 'RS00170GT'`.
  - The same body sent twice → the second answer is also 200 `corrected`, and the database has 1 `corrected` event.
  - Archived product → 404 with its message, and the label is unchanged.
  - A sold label → 409.
  - Id `abc` and `999999` → 404.
  - qa, approver, viewer, norole → 403. Signed out → 401 (or a 307 to login, as the other label routes answer).
- [ ] **Step 2: Run** `npm run test:api`. Expected: the new tests FAIL with 404 (no route).
- [ ] **Step 3: Implement the route,** modelled on `src/app/lib/pieces/label-action.ts` (permission, `parseTypedPiece`, `isUuid` for both ids). It maps `unknown` → 404, `not_correctable` → 409, and the `P0002` error → 404 with the product message.
- [ ] **Step 4: Run** `npm run test:api`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): correct a label's product`.

### Task 3: Text and grouping helpers

**Files:**
- Modify: `src/types/pieces.ts` (`PieceEvent` gains `etiquetado_antes?: string | null; etiquetado?: string | null`), `src/app/lib/pieces/text.ts`
- Create: `src/app/lib/pieces/label-lists.ts`, `src/app/lib/pieces/label-lists.test.ts`
- Test: `src/app/lib/pieces/text.test.ts` (exists or create)

**Interfaces:**
- Produces: `describeEvent` handles `'corrected'` → `'Producto corregido: RQ00003GT → RS00170GT'`.
- Produces: `parseLabelSearch(text: string): { number: number } | { code: string } | null`. Digits only (after trim) give a number, `000123` → 123. Otherwise an uppercased, trimmed code. Empty gives null.
- Produces: `groupLabels(pieces: Pick<StockPiece, 'id' | 'etiquetado' | 'ubicacion'>[]): { etiquetado: string; pieces: { id: number; ubicacion: string | null }[] }[]`. Numbers ascending within a group; groups sorted by size descending, then by code (`localeCompare('es', {numeric: true})`).

- [ ] **Step 1: Write the unit tests** for those three behaviors, with the exact values above. Also: `parseLabelSearch(' rq0000 ')` → `{code: 'RQ0000'}`, and `parseLabelSearch('   ')` → null.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL, the functions are missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(labels): text and grouping for label lists`.

### Task 4: Etiquetas page: side by side lists, search, label window, correcting

**Files:**
- Modify: `src/app/etiquetas/page.tsx`, `src/components/pieces/LabelForm.tsx` (one compact row: Producto, Cantidad, Imprimir; same behavior), `src/components/pieces/ReprintButton.tsx` (optional `rack?: string`, passed on to the print page as `&rack=`)
- Create: `src/components/pieces/LabelLists.tsx` (client: two sections; tabs below `lg`), `src/components/pieces/LabelDialog.tsx` (client `<dialog>`, built like `RackDialog`), `src/components/pieces/CorrectProduct.tsx` (client form)
- Delete: `src/components/pieces/UnscannedLabels.tsx` (its cancel moves into `LabelDialog`)
- Test: `tests/e2e/label-lists.spec.ts`; update `tests/e2e/labels.spec.ts` and any spec that expects "Impresas sin escanear"

**Interfaces:**
- Consumes: Task 2's route; Task 3's `parseLabelSearch`, `groupLabels`; `EtiquetadoSearch`; `/api/labels/[id]/reprint`; `/api/labels/[id]/cancel`.
- Produces: `<CorrectProduct piece={{id, etiquetado}} submitLabel={(code) => string} onCorrected={(piece: StockPiece) => void} />`. It makes one `scan_id` per (piece id, product id) and shows errors with `ErrorMessage`. Task 5 and Task 6 reuse it.
- Page data: two queries on `stock_pieces`, `status = 'printed'` and `status = 'in_rack'`. Each has an exact count, `order id desc`, `limit 500`, and is filtered by `?q=` (number → `eq id`; code → `ilike %CODE%`).

- [ ] **Step 1: Write `tests/e2e/label-lists.spec.ts`:**
  - **At 1280 px:** print 3 labels and put 1 in A14. `region "Libres para usar"` shows heading count 2 and chips `No. …` for both. `region "Asignadas"` shows 1 chip with `A14`. Both are visible at once, side by side: the second box's `x` is greater than the first box's right edge.
  - **At 390 px:** a tablist with tabs `Libres (2)` and `Asignadas (1)`. Only one list is visible at a time.
  - **Search:** `?q=` via the search box with the number of the A14 label, typed without zeros → only that chip. `rq0000` → all three labels.
  - **Clicking a free chip** opens a dialog with heading `No. 000NNN`, product `RQ00003GT`, status `Libre`, and buttons Reimprimir, Corregir producto, Cancelar etiqueta, plus a link `Ver historial` to `/p/<id>`. A chip in a rack shows `En rack A14` and has no Cancelar.
  - **Correct:** Corregir producto → Producto `RS00` → option RS00170GT → button `Corregir a RS00170GT`. Then the URL is `/etiquetas/imprimir?pieza=<id>`, the label sheet shows `RS00170GT`, and the history in the DB is `printed,corrected,reprinted`.
  - **Cancel** from the dialog (accept the confirm) → the label leaves Libres.
  - qa → "Tu cuenta no puede imprimir etiquetas." (unchanged).
- [ ] **Step 2: Run** `bash tests/db/run.sh --load && npx playwright test label-lists`. Expected: FAIL.
- [ ] **Step 3: Implement** the page, the components and the compact LabelForm. Each product group shows at most 30 chips, then `y N más`. When a list loaded fewer rows than its count, it says `Se muestran las 500 más recientes. Busca un número o producto para ver otras.` After a correction, `CorrectProduct.onCorrected` in `LabelDialog` calls the reprint route, then `router.push('/etiquetas/imprimir?pieza=<id>')`. Before that it shows "La etiqueta impresa dice RQ00003GT: se abrirá para reimprimirla" while it works. Update `stubProductSearch` so it also answers `OTHER_PRODUCT`.
- [ ] **Step 4: Run** the new spec and `labels.spec.ts`. Expected: pass.
- [ ] **Step 5: Commit** `feat(etiquetas): free and assigned labels side by side, correct a label`.

### Task 5: Piece page: correct and show corrections

**Files:**
- Modify: `src/app/p/[id]/page.tsx` (select `etiquetado_antes, etiquetado` in events; render `CorrectProduct` for `canPrint` and status `printed`/`in_rack`)
- Test: `tests/e2e/label-lists.spec.ts` (one more test)

- [ ] **Step 1: Write the test.** As editor, open `/p/<id>` of a label in A14 → Corregir producto → RS00170GT → the print page opens. Back on `/p/<id>`: heading `RS00170GT`, and the history contains `Producto corregido: RQ00003GT → RS00170GT`. As viewer, the page has no "Corregir producto". A sold label has no "Corregir producto" even for an editor.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it. Expected: pass.
- [ ] **Step 5: Commit** `feat(piece): correct the product from its page`.

### Task 6: Registrar: "Es otro producto" at the rack

**Files:**
- Modify: `src/components/pieces/ScanAlert.tsx` (optional `secondary?: { label: string; onClick: () => void }` button between the main action and close), `src/components/pieces/ScanIn.tsx`
- Test: `tests/e2e/scan-in.spec.ts` (new tests)

**Interfaces:**
- Consumes: `CorrectProduct` (Task 4), `ReprintButton` with `rack` (Task 4).
- ScanIn state: `correcting: Question | null`, and `corrected: Map<number, string>` (piece id → old product) for the list lines.

- [ ] **Step 1: Write the tests:**
  - Scan-type a printed RQ00003GT label in A14 → question → `Es otro producto` → dialog with Producto → RS00170GT → `Corregir y agregar a A14`. The list line matches `/✓ RS00170GT No\. \d+ en A14.*corregida/` and has a `Reimprimir` button. In the DB: `in_rack@A14`, history `printed,corrected,scanned_in`.
  - `Cancelar` in the correction dialog adds nothing, and the label stays `printed` with RQ00003GT.
  - With `/api/pieces/*` lookups delayed past 5 s (route handler waits 6 s), the question shows only the number and still offers `Es otro producto`.
  - Correction refused (route mocked to 409) → the error shows in the dialog, and nothing is added.
- [ ] **Step 2: Run** `npx playwright test scan-in`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `Es otro producto` sets `correcting`. The correction dialog is an `alertdialog` with `CorrectProduct` (`submitLabel` = `Corregir y agregar a ${rack}`) and `Cancelar`. `onCorrected` closes the question, records `corrected`, then calls `getQueue().add(pieceId, question.rack)`. The scanner stays paused while `correcting` is set. A line for a piece in `corrected` appends `. Etiqueta corregida, reimprímela` and renders `ReprintButton` with `rack`.
- [ ] **Step 4: Run** `npx playwright test scan-in sounds`. Expected: pass.
- [ ] **Step 5: Commit** `feat(registrar): correct a label's product while scanning it in`.

### Task 7: Whole check and hand-off

- [ ] Run unit, DB, API, all browser tests (after `--load`), types, lint and build. All must pass.
- [ ] Take screenshots on a computer and a phone (Etiquetas lists, label window, correction, the Registrar correction dialog) with a temporary `tests/e2e/zz-shot.spec.ts`, deleted afterwards. Send them.
- [ ] Stop the test DB and Docker (this also stops the user's other containers: say so).
- [ ] Give the user the migration to run by hand (`pbcopy < supabase/migrations/20261216000001_correct_stock_labels.sql`). After they run it, verify read-only: the function exists with the expected signature and grants, the CHECK allows `corrected`, and the two columns exist.
- [ ] Ask before push, PR and merge.

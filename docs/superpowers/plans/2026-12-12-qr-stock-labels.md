# QR Labels and Scanning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Print a numbered QR label for every new piece of glass, and scan pieces in and out of the racks with a phone, with an alert when a piece is already in stock.

**Architecture:** Two new tables hold pieces and their history. Only Postgres functions write to them, so the duplicate check is atomic. Next.js API routes check the permission and call those functions. The phone page reads QR codes in the browser and sends each scan with its own id, so retries are safe.

**Tech Stack:** Next.js 16.1.6, React 19, Supabase (`@supabase/ssr` 0.8), `barcode-detector` 3.2.6, `qrcode` 1.5.4. Tests: `node --test`, `psql` on a local Supabase, `@playwright/test` 1.66.0 with installed Chrome.

**Spec:** `docs/superpowers/specs/2026-12-12-qr-stock-labels-design.md`

## Global Constraints

- Permissions `stock.print.labels` and `stock.scan.inventory`, both granted to super_admin, admin and editor only. Every role (hierarchy level >= 10) can read.
- No direct writes to the new tables for any app role; functions only.
- QR content is exactly `https://stock.app.rhinoautoglass.mx/p/<id>`. Shown number is six digits, zero-padded: `No. 000123`.
- Label 60 × 30 mm, QR 24 mm, error correction `Q`, margin 4 modules.
- 1 to 100 labels per print. Out-of-view time is 1500 ms.
- Rack names: trimmed, inner spaces collapsed, upper case, 1 to 40 characters.
- UI text and API errors in Spanish; never a raw database error. Follow `DESIGN-GUIDELINES.md`.
- Never show a scan as saved unless the server said so.
- Tests run only against `127.0.0.1` / `localhost`. Production: the owner applies SQL by hand; never `supabase db push`.
- Merging to `main` deploys to production. Push, open and merge pull requests only with the owner's go-ahead.

## Review Focus

1. **The session expires mid-shift.** The proxy redirects API calls to `/login` and `fetch` follows, so a login page could pass for success. Expect `No guardado` and a sign-in message. (Task 4)
2. **The rack is changed while an earlier scan is still retrying.** That scan must be saved to the rack chosen when it was scanned. (Task 4)
3. **Double tap on Imprimir, or reloading the print page.** Expect one set of numbers, not two. (Tasks 1 and 3)
4. **The phone locks or switches app, and the camera stream dies.** Expect the camera to restart on return, with the list intact. (Task 5)
5. **Leaving the page with unsaved scans.** Expect the browser's leave warning. (Task 5)

## Files

| File | Responsibility |
| --- | --- |
| `supabase/migrations/20261212000003_stock_pieces.sql` | Tables, policies, functions, permissions |
| `tests/stack/supabase/config.toml`, `tests/db/run.sh`, `tests/db/stock_pieces.sql` | Local database and its tests |
| `src/types/pieces.ts` | Shared types |
| `src/app/lib/pieces/labels.ts` | QR text, number format, rack name, label size |
| `src/app/lib/pieces/scan-gate.ts` | Decides when a label in view is a new scan |
| `src/app/lib/pieces/client.ts`, `scan-queue.ts` | Sending scans, retries |
| `src/app/api/labels/**`, `src/app/api/pieces/**` | API routes |
| `src/app/etiquetas/**`, `src/app/escanear/page.tsx`, `src/app/p/[id]/page.tsx` | Pages |
| `src/components/pieces/*` | `LabelForm`, `LabelSheet`, `Scanner`, `ScanIn`, `ScanOut`, `PiecesTable` |

---

## Release 1: printing

### Task 1: Database

**Files:** Create the migration, `tests/stack/supabase/config.toml`, `tests/db/run.sh`, `tests/db/stock_pieces.sql`. Modify `package.json`.

**Interfaces — Produces** (all `SECURITY DEFINER`, `SET search_path = ''`, executable by `authenticated` only; actor is `auth.jwt() ->> 'email'`):

```sql
print_stock_labels(p_product_code_id uuid, p_quantity integer, p_batch_id uuid) RETURNS SETOF public.stock_pieces
reprint_stock_label(p_piece_id bigint, p_scan_id uuid) RETURNS public.stock_pieces
cancel_stock_label(p_piece_id bigint, p_scan_id uuid) RETURNS public.stock_pieces
scan_stock_piece_in(p_piece_id bigint, p_rack text, p_scan_id uuid, p_confirm text DEFAULT NULL) RETURNS jsonb
scan_stock_pieces_out(p_piece_ids bigint[], p_reason text, p_scan_id uuid) RETURNS jsonb
```

- [ ] **Step 1: Local stack.** `tests/stack` is a Supabase CLI project with `project_id = "rhino-stock-test"` and ports 59420 to 59429. `run.sh` starts it (db, auth, rest and gateway only), refuses a `DB_URL` that is not local, loads `${RHINO_SCHEMA:-../rhino-product-code-description/supabase/e2e/schema.sql}` the way that repo's `scripts/e2e-db.sh` does, creates one user per role plus `norole` as `<role>@example.test`, inserts one active product code `RQ00003GT` and one archived, applies migrations `20261212000001` to `20261212000003`, and runs the test file. Add `"test:db": "bash tests/db/run.sh"`.

- [ ] **Step 2: Write the failing tests** in `tests/db/stock_pieces.sql`. Everything rolls back, and any mismatch raises an exception. Assert:

| Given | Call | Expect |
| --- | --- | --- |
| super_admin, admin, editor | print 2 | 2 rows, `printed`, `etiquetado = 'RQ00003GT'`, 2 `printed` events |
| quality_assurance, approver, viewer, norole | each of the five functions | SQLSTATE `42501`, nothing written |
| editor | print with the same `p_batch_id` twice | same ids, 2 rows in total |
| editor | quantity 0, 101 | `22023` |
| editor | archived or missing product | `P0002` |
| `printed` | in, rack `' a  14 '` | `added`, `ubicacion = 'A 14'` |
| in A14 | in A14, new scan id | `duplicate_same_rack`, no new event, `last.actor` is who added it |
| in A14 | in A14, **same** scan id | `added`, no new event |
| in A14 | in B35 | `duplicate_other_rack`, still A14 |
| in A14 | in B35, `p_confirm = 'move'` | `moved`, now B35 |
| `sold` | in | `already_out` |
| `sold` | in, `p_confirm = 'return'` | `returned`, `in_rack` |
| `sold` | in, `p_confirm = 'move'` | `already_out` |
| `cancelled`; id 999999 | in | `cancelled`; `unknown` |
| any | rack `''` or 41 characters | `22023` |
| two in rack, one `printed` | out, `sold` | `saved`, all `sold`, `ubicacion` null |
| one in rack, one `sold` | out | `conflict`, the sold one has `problem = 'already_out'`, nothing changed |
| saved list | same scan id again | `saved`, no new events |
| `p_reason = 'lost'`, or an empty list | out | `22023` |
| `printed`; `in_rack` | cancel | `cancelled`; SQLSTATE `55000` |
| every role | direct insert, update, delete on both tables | `42501` |
| viewer; norole | select | sees rows; sees none |
| anon | execute any of the five | `42501` |

Add to `run.sh`: two `psql` sessions at once scanning the same printed piece into different racks. Expect exactly one `added` and one `scanned_in` event.

- [ ] **Step 3: Run `npm run test:db`.** Expected: FAIL, the migration file does not exist.

- [ ] **Step 4: Write the migration.** Start from this, in one transaction:

```sql
CREATE TABLE public.stock_pieces (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_code_id uuid NOT NULL,
  etiquetado text NOT NULL,
  status text NOT NULL DEFAULT 'printed'
    CHECK (status IN ('printed', 'in_rack', 'sold', 'broken', 'cancelled')),
  ubicacion text,
  batch_id uuid NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_pieces_rack_iff_in_rack CHECK ((status = 'in_rack') = (ubicacion IS NOT NULL))
);
CREATE TABLE public.stock_piece_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  piece_id bigint NOT NULL REFERENCES public.stock_pieces (id),
  action text NOT NULL CHECK (action IN
    ('printed', 'reprinted', 'scanned_in', 'moved', 'sold', 'broken', 'returned', 'cancelled')),
  ubicacion text,
  actor text NOT NULL,
  scan_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (piece_id, scan_id)
);
```

  Decisions the signatures do not show:
  - Index `stock_pieces (status, etiquetado, ubicacion)` and `stock_pieces (batch_id)`.
  - RLS on. One SELECT policy per table, `(SELECT public.current_user_hierarchy_level()) >= 10`. Revoke everything from `anon`, and everything except SELECT from `authenticated`.
  - The product is valid when `product_codes.status = 'active'`; `etiquetado` is `product_code_data->>'generated'`.
  - Printing takes `pg_advisory_xact_lock(hashtextextended(p_batch_id::text, 0))` before checking for the batch. Scans take `SELECT ... FOR UPDATE`, in id order for a list.
  - Each scan function looks for an event with its `(piece_id, scan_id)` after locking, and returns that outcome before looking at the status.
  - Scan-in returns `{"result", "piece", "last"}`; scan-out returns `{"result", "pieces": [{"id", "etiquetado", "status", "ubicacion", "problem"}]}` with `problem` one of `already_out`, `cancelled`, `unknown` or null. A list holds 1 to 200 pieces.
  - Add both permissions and their three grants, then check them in a `DO` block, as `20261212000001` does. End with commented rollback SQL.

- [ ] **Step 5: Run `npm run test:db`.** Expected: every check passes, exit 0.
- [ ] **Step 6: Commit** `feat(db): stock pieces, history and scan functions`.

### Task 2: Label helpers, permissions and label API

**Files:** Create `src/types/pieces.ts`, `src/app/lib/pieces/labels.ts`, `labels.test.ts`, `src/app/api/labels/route.ts`, `src/app/api/labels/[id]/reprint/route.ts`, `src/app/api/labels/[id]/cancel/route.ts`, `tests/api/session.ts`, `tests/api/labels.test.ts`. Modify `src/app/lib/auth/permissions.ts`, `src/app/lib/inventory/responses.ts`, `tsconfig.json` (`allowImportingTsExtensions`), `package.json`.

**Interfaces — Produces:**

```ts
// types/pieces.ts
type PieceStatus = 'printed' | 'in_rack' | 'sold' | 'broken' | 'cancelled'
interface StockPiece { id: number; product_code_id: string; etiquetado: string; status: PieceStatus; ubicacion: string | null; batch_id: string; created_by: string; created_at: string; updated_at: string }
interface PieceEvent { action: string; ubicacion: string | null; actor: string; created_at: string }
type ScanInResult = 'added' | 'moved' | 'returned' | 'duplicate_same_rack' | 'duplicate_other_rack' | 'already_out' | 'cancelled' | 'unknown'
interface ScanInResponse { result: ScanInResult; piece: StockPiece | null; last: PieceEvent | null }
interface ScanOutResponse { result: 'saved' | 'conflict'; pieces: { id: number; etiquetado: string | null; status: PieceStatus | null; ubicacion: string | null; problem: 'already_out' | 'cancelled' | 'unknown' | null }[] }
// labels.ts
const LABEL: { widthMm: 60; heightMm: 30; qrMm: 24 }
function pieceUrl(id: number): string
function formatPieceNumber(id: number): string            // 123 -> '000123'
function parseScannedPiece(text: string): number | null   // QR content
function parseTypedPiece(text: string): number | null     // typed by hand
function normalizeRack(text: string): string | null       // null when not 1..40 characters
// StockPermissions gains: canPrint, canScan
```

- [ ] **Step 1: Write the failing unit tests** in `labels.test.ts`:

```ts
assert.equal(pieceUrl(123), 'https://stock.app.rhinoautoglass.mx/p/123')
assert.equal(formatPieceNumber(1234567), '1234567')
assert.equal(parseScannedPiece(pieceUrl(123)), 123)
for (const other of ['123', 'https://example.com/p/123', pieceUrl(123) + '/x', 'https://stock.app.rhinoautoglass.mx/p/0'])
  assert.equal(parseScannedPiece(other), null)
for (const typed of ['123', ' 000123 ', 'No. 000123']) assert.equal(parseTypedPiece(typed), 123)
assert.equal(parseTypedPiece('RQ00003GT'), null)
assert.equal(normalizeRack(' a  14 '), 'A 14')
assert.equal(normalizeRack('x'.repeat(41)), null)
```

- [ ] **Step 2: Add `"test": "node --test 'src/**/*.test.ts'"` and run `npm test`.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement `labels.ts` and the types.** Run `npm test`. Expected: PASS.
- [ ] **Step 4: Write the failing API tests.** `session.ts` exports `signIn(role): Promise<(path, init?) => Promise<Response>>`, which builds the session cookies with `createServerClient` and `getAuthCookieOptions('localhost:3100')`. `"test:api"` loads the database with `run.sh`, starts `next dev -p 3100` with the local stack's URL and key set as environment variables, and stops if that URL is not local. Assert:
  - `POST /api/labels` `{ product_code_id, quantity: 2, batch_id }`: 201 with 2 pieces for editor; 403 for quality_assurance and viewer; the same `batch_id` again gives the same ids; quantity 101 gives 400; an archived product gives 404.
  - `POST /api/labels/:id/cancel` `{ scan_id }`: 200 when printed, 409 `La etiqueta ya fue escaneada y no se puede cancelar` when in a rack, 403 for viewer. `reprint`: 200 for editor, 403 for viewer.
- [ ] **Step 5: Implement.** `getStockPermissions` now compares `action.resource` pairs. `databaseError` also maps `P0002` to 404, `22023` to 400 and `55000` to 409. Routes follow `src/app/api/inventory/[id]/route.ts`: 401, then 403, then the body.
- [ ] **Step 6: Run `npm test && npm run test:api && npx tsc --noEmit && npm run lint`.** Expected: all pass.
- [ ] **Step 7: Commit** `feat(labels): label helpers, permissions and API`.

### Task 3: Print page and piece page

**Files:** Create `src/app/etiquetas/page.tsx`, `src/app/etiquetas/imprimir/page.tsx`, `src/app/p/[id]/page.tsx`, `src/components/pieces/LabelForm.tsx`, `LabelSheet.tsx`, `playwright.config.ts`, `tests/e2e/labels.spec.ts`. Modify `src/components/inventory/EtiquetadoSearch.tsx`, `src/components/UserMenu.tsx`.

**Interfaces — Consumes:** Task 2. **Produces:** `/etiquetas/imprimir?lote=<batch_id>` and `?pieza=<id>`; `EtiquetadoSearch` gains optional `onSelectProduct?: (product: { id: string; code: string }) => void`.

- [ ] **Step 1: Write the failing e2e tests** (`channel: 'chrome'`, the local server from Task 2, cookies from `session.ts`, `/api/inventory/search` stubbed to return the local product):
  - Editor picks `RQ00003GT`, quantity 3, double-clicks **Imprimir**: the print page shows 3 labels, and the database holds 3 pieces. Reloading still shows the same 3.
  - Each label shows `RQ00003GT`, `No. 000…` and the date, and its QR, decoded from a screenshot, equals `pieceUrl(id)`.
  - The page as PDF has 3 pages of 60 × 30 mm.
  - Viewer opens `/etiquetas`: no form, and the text `Tu cuenta no puede imprimir etiquetas.`
  - `/etiquetas` lists those 3 under `Impresas sin escanear`; cancelling one leaves 2.
  - `/p/<id>` shows product, number, status and history for a viewer; `/p/999999` shows `Esta etiqueta no existe.`
- [ ] **Step 2: Run `npm run test:e2e`.** Expected: FAIL, 404 pages.
- [ ] **Step 3: Implement.** `LabelForm` creates `batch_id` once per form, replaces it only after a successful print, and disables the button while sending. `LabelSheet` is a server component using `QRCode.toString(pieceUrl(id), { type: 'svg', errorCorrectionLevel: 'Q', margin: 4 })` and `@page { size: 60mm 30mm; margin: 0 }`, one label per page; long product codes shrink instead of overflowing. The print page opens the print dialog once on load and has an **Imprimir** button. **Reimprimir** on `/p/[id]` logs the reprint, then opens `?pieza=`. Both menu links follow the permissions.
- [ ] **Step 4: Run every test command, `npx tsc --noEmit`, `npm run lint` and `npm run build`.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(labels): print labels and show a piece`.

**Release gate 1.** The owner runs `20261212000003` in the Supabase SQL editor; check the grants read-only; then pull request and merge with their go-ahead. They print one label on their printer, read it with a phone's normal camera, and cancel it. Adjust `LABEL` if their label size differs.

---

## Release 2: scanning in

### Task 4: Scan logic

**Files:** Create `src/app/lib/pieces/scan-gate.ts`, `client.ts`, `scan-queue.ts`, and a `.test.ts` for each.

**Interfaces — Produces:**

```ts
function createScanGate(outOfViewMs = 1500): { see(ids: number[], now: number): number[] }
type Saved<T> = { ok: true; value: T } | { ok: false; retry: boolean; message: string }
function postJson<T>(url: string, body: unknown, fetcher?: typeof fetch): Promise<Saved<T>>
interface QueuedScan { scanId: string; pieceId: number; rack: string; confirm?: 'move' | 'return'; state: 'saving' | 'retrying' | 'done' | 'failed'; response?: ScanInResponse; message?: string }
function createScanQueue(save: (scan: QueuedScan) => Promise<Saved<ScanInResponse>>, onChange: (scans: QueuedScan[]) => void, delaysMs = [2000, 5000, 10000]): {
  add(pieceId: number, rack: string, confirm?: 'move' | 'return'): void
  retry(scanId: string): void
  unsaved(): number
}
```

- [ ] **Step 1: Write the failing tests:**
  - Gate: `see([1], 0)` is `[1]`; `see([1], 5000)` after being seen every 100 ms is `[]`; gone for 1499 ms then back is `[]`; gone for 1500 ms then back is `[1]`; `see([1, 2], 0)` is `[1, 2]`.
  - `postJson`: a network error or 503 gives `retry: true`; a response with `redirected: true`, or HTML with status 200, gives `retry: false` and `Tu sesión terminó. Inicia sesión y vuelve a intentar.`; a 403 gives `retry: false` with the server's message.
  - Queue (mock timers): two failures then success calls `save` three times with the **same** `scanId` and ends `done`; delays are 2, 5, 10, 10 seconds; a scan added with rack `A14` is saved with `A14` after a later one is added with `B35`; `retry: false` ends `failed` and `retry()` sends it again with the same `scanId`; `unsaved()` counts everything not `done`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL, modules not found.
- [ ] **Step 3: Implement.** Run `npm test`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(scan): scan gate, client and retry queue`.

### Task 5: Scan-in page and stock list

**Files:** Create `src/app/api/pieces/in/route.ts`, `src/app/escanear/page.tsx`, `src/components/pieces/Scanner.tsx`, `ScanIn.tsx`, `PiecesTable.tsx`, `scripts/copy-wasm.mjs`, `tests/api/pieces.test.ts`, `tests/e2e/qr-video.ts`, `tests/e2e/scan-in.spec.ts`. Modify `src/app/lista-inventario/page.tsx`, `src/components/UserMenu.tsx`, `package.json`, `.gitignore`.

**Interfaces — Produces:**

```ts
function Scanner(props: { paused: boolean; onScan: (pieceId: number) => void; onUnknown: () => void }): JSX.Element
function playSound(kind: 'ok' | 'alert'): void   // exported from Scanner.tsx
// POST /api/pieces/in { piece_id, rack, scan_id, confirm? } -> 200 ScanInResponse
```

- [ ] **Step 1: Write the failing API tests:** 200 `added` for editor; 200 `duplicate_same_rack` the second time; 403 for quality_assurance and viewer; rack `''` gives 400; signed out never gives 200 JSON.
- [ ] **Step 2: Write the failing e2e tests.** `qr-video.ts` writes a Y4M file showing given QR codes for given times. Chrome plays it as the camera with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-video-capture=<file>`. Assert:
  - Label in view 3 s: one line `✓ RQ00003GT No. …`, no alert, one `scanned_in` event.
  - In view, gone 2 s, back: alert `No. … ya está en A14` with date and person. Scanning is paused until **Entendido**, and the piece is still counted once.
  - Piece in B35 while the rack is A14: **Mover a A14** moves it. Sold piece: `ya salió del stock (vendida)`, and **Regresar al stock** returns it.
  - A QR with other text: `Este código no es una etiqueta de Rhino Stock`.
  - Server unreachable: the line is red with `No guardado`, and turns to ✓ when it is back; closing the page meanwhile asks for confirmation.
  - Camera track stopped and the page shown again: the camera restarts and the list is intact.
  - Camera refused: instructions, and typing `000123` still works.
  - `/lista-inventario`: **Piezas con QR** shows `RQ00003GT`, `A14`, `1` to a viewer; **Conteo manual** is today's table unchanged.
- [ ] **Step 3: Run both suites.** Expected: FAIL, 404.
- [ ] **Step 4: Implement.**
  - `copy-wasm.mjs` copies `zxing-wasm/reader/zxing_reader.wasm` to `public/` in `predev` and `prebuild`; the copy is in `.gitignore`. `prepareZXingModule({ overrides: { locateFile } })` points to it, and nothing loads from a CDN.
  - `Scanner` starts on **Empezar a escanear** with `facingMode: 'environment'`, reads about 8 frames a second, and passes every label in the frame through the gate.
  - The rack field suggests the racks found in `stock_pieces` and `product_stock`, normalized. No scanning until one is chosen.
  - Without `canScan` the page shows `Tu cuenta no puede escanear piezas.`
- [ ] **Step 5: Run every test command, `npx tsc --noEmit`, `npm run lint` and `npm run build`.** Expected: all pass. Confirm in the network log that the `.wasm` comes from this app.
- [ ] **Step 6: Commit** `feat(scan): scan pieces into racks`.

**Release gate 2.** Pull request and merge with the owner's go-ahead. Then an iPhone and an Android scan real pieces at a rack. The Telcel DNS fix must be done first.

---

## Release 3: scanning out

### Task 6: Scan-out

**Files:** Create `src/app/api/pieces/[id]/route.ts`, `src/app/api/pieces/out/route.ts`, `src/components/pieces/ScanOut.tsx`, `tests/e2e/scan-out.spec.ts`. Modify `src/app/escanear/page.tsx`, `tests/api/pieces.test.ts`, `README.md`.

**Interfaces — Consumes:** `Scanner`, `playSound`, `postJson`, `ScanOutResponse`. **Produces:** `GET /api/pieces/:id` → `{ piece: StockPiece; last: PieceEvent }` or 404; `POST /api/pieces/out { piece_ids, reason: 'sold' | 'broken', scan_id }` → 200 `saved`, or 409 with the `conflict` body.

- [ ] **Step 1: Write the failing tests.**
  - API: editor sells 2, gives 200 and both are `sold`; one already sold gives 409 and nothing changes; the same `scan_id` again gives 200; quality_assurance and viewer get 403; reason `lost` gives 400.
  - E2E: in **Salida** with **Vendida**, two pieces scanned show **Registrar salida (2)** and the database is unchanged until it is pressed; afterwards the list in `/lista-inventario` is 2 lower. Scanning a listed piece again does not add it twice. A sold piece alerts `ya salió del stock (vendida)` and is not added. A never-scanned piece is listed with `Nunca se escaneó en un rack`. A piece can be removed from the list. If the save fails, the list stays and the button retries with the same `scan_id`. Switching between **Entrada** and **Salida** with pieces in the list asks first.
- [ ] **Step 2: Run both suites.** Expected: FAIL.
- [ ] **Step 3: Implement.** `postJson` must hand back the 409 body, so `Saved` gains `body?: unknown` on failure. `scan_id` is created with the list and replaced only after `saved`. Add the two permissions and a short "Etiquetas QR" section to the README.
- [ ] **Step 4: Run every test command, `npx tsc --noEmit`, `npm run lint` and `npm run build`.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(scan): scan sold and broken pieces out`.

**Release gate 3.** Pull request and merge with the owner's go-ahead, then one real sale scanned out.

## Before starting

- Docker Desktop running. The tests use their own containers and ports.
- `npm ci` with `NPM_TOKEN` set: the installed `auth-ui` is 0.7.4 and the lockfile needs 0.9.2.
- The sibling repo `rhino-product-code-description` checked out next to this one.

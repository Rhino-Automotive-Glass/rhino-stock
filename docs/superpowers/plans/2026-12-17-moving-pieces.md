# Moving pieces and Movimientos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pieces move rack → hand → rack (by scan or from the rack window, hand-to-hand between people), and an audit page lists every movement.

**Architecture:** A new piece status `in_hand` with `holder`, three new history actions and three history columns, all written by SECURITY DEFINER functions like the existing ones. Two API routes wrap the new functions; the Mover tab reuses the Entrada scan queue; Movimientos is a server page that reads `stock_piece_events` with filters in the URL.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4, Supabase (Postgres, PostgREST via supabase-js), node:test, Playwright.

**Spec:** docs/superpowers/specs/2026-12-17-moving-pieces-design.md

## Global Constraints

- Migration `supabase/migrations/20261217000001_move_pieces.sql`, applied by hand; never `supabase db push`. Production data read-only.
- Functions: `SECURITY DEFINER`, `SET search_path = ''`, actor from `private.stock_actor('scan', 'inventory')`, `REVOKE ALL ... FROM PUBLIC, anon, service_role; GRANT EXECUTE ... TO authenticated` (same pattern as 20261216000001). Lock pieces `ORDER BY id FOR UPDATE`. Idempotent per `(piece_id, scan_id)`.
- Spanish "tú" copy, "Rhino Stock"; Mexico City time (`America/Mexico_City`, UTC-6, no daylight saving).
- Movimientos for `permissions.canConfirm`; moving for `permissions.canScan`.

## Review Focus

1. A retry of the same scan or put-down (same `scan_id`) after a lost answer writes nothing twice and answers the same.
2. Two people scanning the same piece at once: one takes it, the other's answer says who has it; no piece ends with two holders or none.
3. Filter values with commas, quotes or parentheses (person, search) cannot break or widen the PostgREST query.
4. A rack renamed or deleted after pieces were picked up from it: "Regresarlas a su rack" reports them and keeps them in hand.
5. The CSV escapes commas, quotes and line breaks, and refuses people without `canConfirm`.

---

### Task 1: Database

**Files:** Create `supabase/migrations/20261217000001_move_pieces.sql`, `tests/db/move_pieces.sql`. Modify `tests/db/run.sh` (load the migration after 20261216000001; run the new test file).

**Produces:**
- `stock_pieces.status` adds `'in_hand'`; column `holder text`; `CHECK ((status = 'in_hand') = (holder IS NOT NULL))`.
- `stock_piece_events.action` adds `'picked_up','taken','put_down'`; columns `rack_antes text`, `mano_antes text`, `sin_escaneo boolean NOT NULL DEFAULT false`; index on `created_at`.
- `public.pick_up_stock_pieces(p_piece_ids bigint[], p_scan_id uuid, p_scanned boolean DEFAULT true) RETURNS jsonb` → `{"pieces":[{id, etiquetado, result, rack_antes, mano_antes}]}`; result per piece: `picked_up | taken | in_your_hand | held_by_other (screen only) | not_in_stock | already_out | cancelled | unknown`. 1–200 ids.
- `public.put_down_stock_pieces(p_piece_ids bigint[], p_rack text, p_scan_id uuid) RETURNS jsonb` → `{"result":"saved"|"unknown_rack","pieces":[{id, etiquetado, result, ubicacion}]}`; per piece `put_down | not_in_your_hand | no_rack | unknown`. `p_rack NULL` = each to the `rack_antes` of its latest `picked_up` event.
- `scan_stock_piece_in`: `in_hand` → action `put_down` (`mano_antes` = holder, no confirmation), result `put_down`; `moved` now stores `rack_antes`.
- `scan_stock_pieces_out`: from `in_hand` clears `holder`, stores `mano_antes`.
- `correct_stock_piece_product`: also `in_hand`.
- View `stock_piece_counts` adds `in_hand` rows (`ubicacion` NULL) and a last column `holder`.

- [ ] Write `tests/db/move_pieces.sql` (pattern of `label_corrections.sql`, `pg_temp.eq`): pick up from rack (state, event with rack_antes, actor), retry same scan id → same result, one event; already in your hand → nothing written; another editor scans → `taken`, `mano_antes`; screen pick-up of a piece in another hand → `held_by_other`, `sin_escaneo` true on screen pick-ups; printed/sold/cancelled/unknown refusals; viewer and QA refused (42501); put down into rack, unknown rack, piece not in your hand; home return (`p_rack` NULL) and a deleted home rack → `no_rack`; Entrada of a piece in someone's hand → `put_down` with `mano_antes`; Salida from hand; correction in hand; counts view lists a hand row with holder; constraint rejects `in_hand` without holder.
- [ ] Run `bash tests/db/run.sh` → FAIL (functions missing).
- [ ] Write the migration (with read-only check queries and an undo block in comments, like 20261216000001).
- [ ] Run `bash tests/db/run.sh` → "All database checks passed."
- [ ] Commit.

### Task 2: Types, texts and the queue

**Files:** Modify `src/types/pieces.ts`, `src/app/lib/pieces/text.ts` (+ `text.test.ts`), `src/app/lib/pieces/scan-queue.ts` (+ test), `src/components/pieces/useScanQueue.ts`.

**Produces:** `PieceStatus` adds `'in_hand'`; `StockPiece.holder: string | null`; `PieceEvent` adds `rack_antes`, `mano_antes`, `sin_escaneo`; `ScanInResult` adds `'put_down'`; `PickUpResult`, `PickUpResponse`, `PutDownResponse` types. `describeStatus` → `En mano de ${holder}`; `describeEvent` for the three actions (`Levantada de A12`, `Tomada de la mano de x`, `Dejada en S03` (+ `, de la mano de x` when it was someone else's)); `describeScan` for `put_down` ("dejada en"). `createScanQueue<R>` generic over the response; `useScanQueue(userId, kind: 'in' | 'pick-up')` with separate stored lists.

- [ ] Tests first in `text.test.ts` and `scan-queue.test.ts`; `npm test` → FAIL; implement; `npm test` → pass. Commit.

### Task 3: API

**Files:** Create `src/app/api/pieces/pick-up/route.ts`, `src/app/api/pieces/put-down/route.ts`. Modify `tests/api/pieces.test.ts`.

**Consumes:** Task 1 functions. **Produces:** `POST /api/pieces/pick-up {piece_ids:number[], scan_id, scanned?:boolean}` → 200 `PickUpResponse`; `POST /api/pieces/put-down {piece_ids, rack: string|null, scan_id}` → 200 `PutDownResponse`. 400 on bad input, 403 without permission, same error mapping as `/api/pieces/out`.

- [ ] API tests (editor picks up and puts down; viewer 403; bad body 400; unknown rack answer); run → FAIL; implement; run `npm run test:api` → pass. Commit.

### Task 4: Mover tab, rack window, header count

**Files:** Modify `src/components/pieces/ModeLinks.tsx` (mode `'in'|'move'|'out'`), `src/app/racks/page.tsx` (`?modo=mover`, loads the hand), `src/components/racks/RackDialog.tsx` and `RackManager.tsx` (pick/put props), `src/components/PageShell.tsx` (+ `InHandLink`), `src/components/pieces/ScanIn.tsx` (map gets no pick-up), `src/components/pieces/ScanOut.tsx` (accepts `in_hand`). Create `src/components/pieces/MovePieces.tsx`. Test `tests/e2e/move.spec.ts`, update `tests/e2e/registrar.spec.ts` (three tabs).

- [ ] e2e first: pick up by typed number (pieces leave A14, header "En mano: 2", hand rows "de A14"), put down via map window "Dejar 2 piezas aquí" in B35; whole rack "Todas (3)" → "Levantar 3 piezas" → "Regresarlas a su rack"; hand-over (piece in editor's hand, admin types it → "tomada de editor@example.test"); Entrada of a piece in a hand; Salida of a piece in a hand; refusal lines; three tabs fill the width. Run → FAIL; implement; run → pass. Commit.

### Task 5: Inventario, Etiquetas, piece page

**Files:** `src/app/lib/pieces/counts.ts`, `src/components/pieces/PiecesTable.tsx`, `src/app/etiquetas/page.tsx` (+ label lists), `src/app/p/[id]/page.tsx`. Test in `tests/e2e/move.spec.ts`.

- [ ] e2e: a piece in a hand shows in Inventario as "En mano de editor@example.test" with "1 pieza en racks, 1 en mano"; under Asignadas in Etiquetas; on its page "En mano de …" and history lines. Run → FAIL; implement; pass. Commit.

### Task 6: Movimientos

**Files:** Create `src/app/lib/movements/movements.ts` (+ `movements.test.ts`), `src/app/movimientos/page.tsx`, `src/app/movimientos/csv/route.ts`, `src/components/movements/*`. Modify `src/components/MainNav.tsx`, `tests/e2e/navigation.spec.ts`. Test `tests/e2e/movements.spec.ts`.

**Produces (lib):** `parseFilters(searchParams) → Filters`; `periodBounds(filters, now) → {from: string, to: string}` (Mexico City midnights as ISO); `ACTION_GROUPS`; `fromTo(event) → {from: Place, to: Place}`; `quoteFilter(value)` for PostgREST; `toCsv(rows)`; `dayLabel(iso, now)`.

- [ ] Unit tests (filters parsing and defaults, period bounds incl. "Fechas", from/to for every action, quoting of `, ( ) "`, CSV escaping, day labels); `npm test` → FAIL; implement; pass.
- [ ] e2e: admin and QA see the nav entry, editor does not and gets the sentence at the URL; rows show from/to/person; filters by rack, person, action, piece number narrow the list and live in the URL; "En mano ahora" with a red card after 24 h; "Ver más antiguos" after 100 rows; CSV download content; 390 px shows cards without sideways scroll. Run → FAIL; implement; pass. Commit.

### Final

- [ ] Full checks: `npx tsc --noEmit`, `npm run lint`, `npm test`, `bash tests/db/run.sh`, `npm run test:api`, `npx playwright test`, `npm run build`.
- [ ] Self-review of the whole branch (no subagent: the user has not asked for one).

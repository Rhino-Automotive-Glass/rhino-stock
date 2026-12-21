---
name: rhino-stock
description: Use when working in the rhino-stock repository (Rhino Automotive Glass's warehouse stock app), or answering questions about it - pages, API routes, Supabase migrations, tests, QR labels, pieces, racks and areas, pieces "en mano", Movimientos, manual counts, or Stock permissions - and before running anything against its database or deploying.
---

# Rhino Stock

## Overview

A Next.js 16 + Supabase app, in Spanish, that tracks every piece of glass in the warehouses by its own
QR label: printed, scanned into a rack, picked up and put down, handed over, scanned out. Humans' docs:
`README.md` (architecture, data, permissions), `docs/user-guide.md` (every screen), and
`docs/superpowers/specs/` (why each feature is the way it is). Read the spec before changing a feature.

## Rules that protect production

| Rule | Why |
| --- | --- |
| `.env.local` points at **production**. For local work: `bash tests/db/run.sh --load` then `bash tests/serve.sh` (port 3100). | `npm run dev` reads and writes live data. |
| Production database: read-only queries only, no "test" rows. | Real stock; history cannot be deleted. |
| Migrations are applied in production **by hand in the Supabase SQL editor**, by the owner. Only when they explicitly ask you to run one: `supabase db query --remote=uzgomevojvzdzfunjhdr --yes --file <migration>` (Supabase MCP `execute_sql` is refused). **Never `supabase db push`.** | One Supabase project serves every Rhino app; push would touch their migrations. |
| App code that needs a new migration merges only after that migration is live in production. Check read-only first: `supabase db query --remote=uzgomevojvzdzfunjhdr --read-only "<sql>"`. | The merge deploys at once; the app would call tables, views and functions that do not exist yet. |
| Do not change Supabase settings, email templates, or the Rhino Access repo. | Shared by all Rhino apps. |
| Ask before push, pull request and merge. | Merging to `main` deploys production on Vercel. |
| Never change the QR address `https://stock.app.rhinoautoglass.mx/p/<id>` (`src/app/lib/pieces/labels.ts`). | It is printed on real labels. |

## Domain quick reference

| Term (UI / column) | Meaning |
| --- | --- |
| Producto / `etiquetado` | Product code, e.g. `RQ00003GT`. Read only through the product interface `private.stock_product(uuid)` / `private.stock_product_search(text, int)`: Rhino adapter over `product_codes` (Rhino Code), or `public.stock_products` in standalone installs. Never query `product_codes` from new code. |
| Pieza, etiqueta / `stock_pieces.id` | One piece and its label; shown as `No. 000123`. |
| Área / `stock_areas` | Zone holding racks. |
| Rack / `stock_racks.name`, `ubicacion` | Trimmed, capitals, ≤ 40 chars, unique across areas. `stock_pieces.ubicacion` references it (`ON UPDATE CASCADE`). |
| En mano / `holder` | Email of who carries the piece; set exactly when `status = 'in_hand'`. |
| Conteo manual / `product_stock` | Typed rows, two blind counts (`unidades`, `unidades_2`), `confirmado_por`. No history. Read only through `stock_manual_counts()`, which hides the other person's count; signed-in users can `SELECT` only `id` and `updated_at` on the table. |

Statuses: `printed → in_rack ⇄ in_hand → sold | broken`; a `printed` label can become `cancelled`.
History actions (`stock_piece_events.action`): `printed reprinted cancelled corrected scanned_in returned
moved picked_up taken put_down sold broken`; columns `rack_antes`, `mano_antes`, `sin_escaneo`
(picked up from a screen, not scanned), and `rack_id`, `area`, `rack_antes_id`, `area_antes`, which a
trigger records at insert (null on events before 2026-12-19). Read views: `stock_hand_pieces` and
`stock_hands` (who holds what, since when); `stock_movement_places` and `stock_movement_people`
(Movimientos filter choices, past ones included).

Permissions (`src/app/lib/auth/permissions.ts`, from Rhino Access `stock.*`):

| Flag | Permission | Roles |
| --- | --- | --- |
| `canScan` | `scan.inventory` — Entrada, Mover, Salida | super_admin, admin, editor |
| `canPrint` | `print.labels` — print, reprint, cancel, correct | super_admin, admin, editor |
| `canManageRacks` | `manage.racks` | super_admin, admin |
| `canConfirm` | `approve.inventory` — confirm counts, Movimientos | super_admin, admin, quality_assurance |
| `canCreate` / `canAdjust` / `canDelete` | manual count rows | see README |

A user with no role is a viewer, on purpose: do not "fix" it.

## How changes are made

**Pieces are written only by database functions.** The app reads `stock_pieces` / `stock_piece_events`;
every change is an RPC (`print_stock_labels`, `register_stock_piece` (print and place in one transaction),
`scan_stock_piece_in`, `pick_up_stock_pieces`, `put_down_stock_pieces`, `scan_stock_pieces_out`,
`correct_stock_piece_product`, `reprint_stock_label`, `cancel_stock_label`). A new write follows the same shape:

- SQL: `SECURITY DEFINER`, `SET search_path = ''`, schema-qualified names; the caller's email from
  `private.stock_actor('<action>', '<resource>')` (raises `42501` without the permission); lock pieces with
  `ORDER BY id FOR UPDATE`; return the earlier answer when the same `scan_id` arrives again (when a replay
  must repeat skipped pieces too, store the whole answer, as `private.stock_put_down_requests` does);
  `REVOKE ALL`, then `GRANT EXECUTE ... TO authenticated` only.
- API route (`src/app/api/pieces/put-down/route.ts` is the model): `getCurrentUser` → 401/403 from the
  flag → `actor_id !== userId` → `sessionChanged()` (409) → validate input (`isUuid(scan_id)`, lists capped
  at `MAX_MOVE`) → `supabase.rpc` → `databaseError`.
- Client: the scan id is made once per action, so a retry is the same request, and the body carries
  `actor_id: userId`, so a retry after another account signed in elsewhere is refused. `useScanQueue` and
  `scan-queue.ts` retry; `stored.ts` keeps unsaved scans (and `usePrintOrder` unsent print orders) across
  reloads, per user (shared phones).
- Page: hide what the flag denies; the API and the database refuse it again.

**A migration** (`supabase/migrations/YYYYMMDDNNNNNN_name.sql`, one `BEGIN … COMMIT`):

1. Name every new table, view and function with `stock` or `rack` in it.
2. Add the undo to `tests/db/without_stock.sql` when it changes a shared table other than
   `product_stock` rules/grants or Stock permissions, or creates a table outside `public` (that script
   drops only `public.stock_*` tables and views and `stock`/`rack` functions), e.g.
   `DROP TABLE IF EXISTS private.stock_put_down_requests CASCADE`.
3. Header: what and why, "Never with `supabase db push`", and once applied, the date and how.
4. Tests in `tests/db/<feature>.sql` (roll back; `pg_temp.act_as(role)`, `pg_temp.eq`, `pg_temp.fails`
   from `helpers.sql`), wired into `tests/db/run.sh`.
5. `npm run test:db`. It also runs `security-invariants.sql` (RLS on every table, pinned `search_path`,
   nothing callable by `anon`).

`run.sh` takes Stock out of the production copy and replays every migration from `20261212000001`: do
not add per-migration lines there.

**Stock as a module (Phase 1B).** New customers get Stock from `supabase/module/` (baseline at
`20261220000001` + product source + registration through Access's API) via `scripts/stock-db.sh`;
later files in `supabase/migrations/` apply to them too. So a new migration must also:

6. Work on both paths: touch only Stock objects, the Access contract and the product interface (a
   product change goes into both adapters: `supabase/module/products/*.sql` and a Rhino migration).
7. Pass `npm run test:standalone:db -- customer-a` and `-- customer-b`, and `npm run test:equivalence`;
   if the catalog changed on purpose, regenerate `supabase/module/expected/catalog-*.txt`
   (`stock-db.sh catalog` on fresh customers A and B) and review the diff.

8. Once any database applied a migration, never edit it (nor `baseline/stock.sql` or an installed
   product source): `stock-db.sh verify`/`install` compare every applied file's SHA-256 with both
   ledgers and stop before changing anything. Give a new file a version newer than every applied one.
   `register.sql` is the one file that may change: install refreshes it (create-only, guarded).

Never apply `supabase/module/` to the Rhino database (the installer refuses it). Never "fix" a
history by rewriting a recorded checksum or inserting ledger rows to make `verify` pass: see Recovery
in `docs/platform/standalone-provisioning.md`. Docs: `docs/platform/`.

The shared ledger `private.platform_migrations` is Access's: `tests/standalone/env.sh` creates it from
the SQL file that Access's `supabase/module.json` publishes (`provisioningLedger`), checked by
`tests/standalone/access-contract.mjs`. Never copy that SQL here, never read it out of Access's shell
scripts, and never let a failed lookup continue without the ledger: `ACCESS_LEDGER=off` is the only,
explicit way to a ledger-free installation (`docs/platform/access-integration.md`). A suite that
rebuilds a customer must stop when the rebuild fails.

## UI conventions

- Spanish with "tú", sentence case; errors say what to do. Scan texts live in
  `src/app/lib/pieces/text.ts`.
- Layout from `DESIGN-GUIDELINES.md` via `PageShell`; nav in `MainNav.tsx`.
- Tailwind 4 colors are oklch: when a test checks an exact color, use an arbitrary hex
  (`border-[#dc2626]`).
- Dates and day groups are Mexico City time, fixed `-06:00` (no daylight saving).

## Tests

| Command | Covers | Needs |
| --- | --- | --- |
| `npm test` | Pure helpers (`node --test`) | nothing |
| `npm run test:db` | SQL rules, permissions, two phones at once | Docker, Supabase CLI, `psql`, `../rhino-product-code-description` |
| `npm run test:api` | Routes, server on :3100 | same |
| `npm run test:e2e` | Playwright; a recorded video is the camera | same + Chrome |

| `npm run test:standalone:{db,api,e2e} -- customer-a\|customer-b` | Same suites on a module installation (A: Rhino-compatible products, B: standalone) | Docker, `../rhino-access` |
| `npm run test:integration` | Two customers isolated, real sign-ins, network guard | same |
| `npm run test:equivalence`, `test:prereq`, `test:later-migrations`, `test:pathb-undo` | Baseline = replay, refusals, upgrades, Path B rollback | same |
| `npm run test:integrity [-- customer-a\|customer-b]` | 35 ledger and source-integrity cases, on disposable copies of the files | same |
| `npm run test:access-ledger [-- customer-a\|customer-b]` | 17 cases: the shared ledger from Access's published contract, refusals, `ACCESS_LEDGER=off` | same |

Replay suites accept `STOCK_STACK_DIR=tests/standalone/legacy` (a separate disposable replay project,
ports 5963x) instead of `tests/stack`.

Also `npm run lint`, `npx tsc --noEmit`, `npm run build`. The product search is real in every suite
(no stub): `search_stock_products` in the local database. Local users: `<role>@example.test`, password in
`tests/db/seed.sql`. Stop the customer environments with `npm run db:stop -- customer-a` / `-- customer-b`. Stop the local database with `(cd tests/stack && supabase stop)`; it does not stop
other projects' containers, but stopping Docker would.

## Common mistakes

| Mistake | Instead |
| --- | --- |
| `update`/`insert` on `stock_pieces` from the app | An RPC: signed-in users only have `SELECT` on the piece tables. |
| `.from('product_stock').select(...)` to read counts | `loadManualCounts` (`src/app/lib/inventory/load.ts`) or `rpc('stock_manual_counts')`: the count columns are not readable. |
| Saving a manual count without the `updated_at` the person saw | The PATCH needs it; the update is conditional on it and answers 409 with the current row. |
| One query for a list that can grow | PostgREST returns at most 1000 rows: `allPages` (`src/app/lib/supabase/pages.ts`), ordered, keyset on `id` where it can. |
| An event's area taken from today's racks | `stock_piece_events.area` / `area_antes`, recorded when it happened (racks get renamed, moved, deleted). |
| A new action that breaks `stock_piece_events_action_check` or Movimientos | Add it to the check in the migration, to `ACTION_GROUPS` and `actionLabel` in `src/app/lib/movements/movements.ts`, and to `describeEvent` in `text.ts`. |
| Day boundaries in UTC | `dayKey` / `periodBounds` in `movements.ts`. |
| A PostgREST `or()` filter with user text | `quoteFilter` in `movements.ts`. |
| Assuming `/escanear` or `/` is a page | Both redirect to `/racks`. |
| Trusting a spec's "Status" line | Specs record the decision; the code and migration headers say what is live. |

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
| Migrations are applied in production **by hand in the Supabase SQL editor**, by the owner, unless they explicitly ask you to run one. **Never `supabase db push`.** | One Supabase project serves every Rhino app; push would touch their migrations. |
| Do not change Supabase settings, email templates, or the Rhino Access repo. | Shared by all Rhino apps. |
| Ask before push, pull request and merge. | Merging to `main` deploys production on Vercel. |
| Never change the QR address `https://stock.app.rhinoautoglass.mx/p/<id>` (`src/app/lib/pieces/labels.ts`). | It is printed on real labels. |

## Domain quick reference

| Term (UI / column) | Meaning |
| --- | --- |
| Producto / `etiquetado` | Product code from `product_codes` (Rhino Code), e.g. `RQ00003GT`. |
| Pieza, etiqueta / `stock_pieces.id` | One piece and its label; shown as `No. 000123`. |
| Área / `stock_areas` | Zone holding racks. |
| Rack / `stock_racks.name`, `ubicacion` | Trimmed, capitals, ≤ 40 chars, unique across areas. `stock_pieces.ubicacion` references it (`ON UPDATE CASCADE`). |
| En mano / `holder` | Email of who carries the piece; set exactly when `status = 'in_hand'`. |
| Conteo manual / `product_stock` | Typed rows, two blind counts (`unidades`, `unidades_2`), `confirmado_por`. No history. |

Statuses: `printed → in_rack ⇄ in_hand → sold | broken`; a `printed` label can become `cancelled`.
History actions (`stock_piece_events.action`): `printed reprinted cancelled corrected scanned_in returned
moved picked_up taken put_down sold broken`; columns `rack_antes`, `mano_antes`, `sin_escaneo`
(picked up from a screen, not scanned).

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
every change is an RPC (`print_stock_labels`, `scan_stock_piece_in`, `pick_up_stock_pieces`,
`put_down_stock_pieces`, `scan_stock_pieces_out`, `correct_stock_piece_product`, `reprint_stock_label`,
`cancel_stock_label`). A new write follows the same shape:

- SQL: `SECURITY DEFINER`, `SET search_path = ''`, schema-qualified names; the caller's email from
  `private.stock_actor('<action>', '<resource>')` (raises `42501` without the permission); lock pieces with
  `ORDER BY id FOR UPDATE`; return the earlier answer when the same `scan_id` arrives again; `REVOKE ALL`,
  then `GRANT EXECUTE ... TO authenticated` only.
- API route (`src/app/api/pieces/put-down/route.ts` is the model): `getCurrentUser` → 401/403 from the
  flag → validate input (`isUuid(scan_id)`, id lists capped) → `supabase.rpc` → `databaseError`.
- Client: the scan id is made once per action, so a retry is the same request. `useScanQueue` and
  `scan-queue.ts` retry, and `stored.ts` keeps unsaved scans across reloads, per user (shared phones).
- Page: hide what the flag denies; the API and the database refuse it again.

**A migration** (`supabase/migrations/YYYYMMDDNNNNNN_name.sql`, one `BEGIN … COMMIT`):

1. Name every new table, view and function with `stock` or `rack` in it.
2. If it changes a shared table other than `product_stock` rules/grants or Stock permissions, add the
   undo to `tests/db/without_stock.sql`.
3. Header: what and why, "Never with `supabase db push`", and once applied, the date.
4. Tests in `tests/db/<feature>.sql` (roll back; `pg_temp.act_as(role)`, `pg_temp.eq`, `pg_temp.fails`
   from `helpers.sql`), wired into `tests/db/run.sh`.
5. `npm run test:db`. It also runs `security-invariants.sql` (RLS on every table, pinned `search_path`,
   nothing callable by `anon`).

`run.sh` takes Stock out of the production copy and replays every migration from `20261212000001`: do
not add per-migration lines there.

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

Also `npm run lint`, `npx tsc --noEmit`, `npm run build`. Local users: `<role>@example.test`, password in
`tests/db/seed.sql`. Stop the local database with `(cd tests/stack && supabase stop)`; it does not stop
other projects' containers, but stopping Docker would.

## Common mistakes

| Mistake | Instead |
| --- | --- |
| `update`/`insert` on `stock_pieces` from the app | An RPC: signed-in users only have `SELECT` on the piece tables. |
| A new action that breaks `stock_piece_events_action_check` or Movimientos | Add it to the check in the migration, to `ACTION_GROUPS` and `actionLabel` in `src/app/lib/movements/movements.ts`, and to `describeEvent` in `text.ts`. |
| Day boundaries in UTC | `dayKey` / `periodBounds` in `movements.ts`. |
| A PostgREST `or()` filter with user text | `quoteFilter` in `movements.ts`. |
| Assuming `/escanear` or `/` is a page | Both redirect to `/racks`. |
| Trusting a spec's "Status" line | Specs record the decision; the code and migration headers say what is live. |

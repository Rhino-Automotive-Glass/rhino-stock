---
name: rhino-stock
description: Use when working in the rhino-stock repository (Rhino Automotive Glass's warehouse stock app), or answering questions about it - pages, API routes, Supabase migrations, tests, QR labels, pieces, racks and areas, pieces "en mano", Movimientos, manual counts, Stock permissions, Stock as an installable module for other customers (supabase/module, scripts/stock-db.sh, customer-a/customer-b environments, migration ledgers, Access's platform_migrations, Phase 1B/1C, brilliant-platform-database) - and before running anything against its database or deploying.
---

# Rhino Stock

## Overview

A Next.js 16 + Supabase app, in Spanish, that tracks every piece of glass in the warehouses by its own
QR label: printed, scanned into a rack, picked up and put down, handed over, scanned out. Live at
`https://stock.app.rhinoautoglass.mx` (Vercel; merging to `main` deploys it). The same database code
also installs as a module for other customers on top of Rhino Access: see `platform.md` in this folder.

Humans' docs: `README.md` (architecture, data, permissions), `docs/user-guide.md` (every screen),
`docs/superpowers/specs/` (why each feature is the way it is; read the spec before changing a feature),
`docs/platform/` (Stock as a module).

## Project map

| Path | What |
| --- | --- |
| `src/app/<section>/page.tsx` | Pages: `escanear` (batch list: Entrada, Mover, Salida), `racks` (map, one rack's Entrada, Levantar piezas, areas), `etiquetas` (+ `imprimir`), `lista-inventario`, `productos` (+ `importar`; standalone only), `movimientos` (+ `csv`), `p/[id]` (what a QR opens), `(auth)/*`, `account/password` |
| `src/app/api/{areas,inventory,labels,pieces,products,racks}/` | Routes the pages call; `pieces/*` and `labels/*` wrap the piece RPCs |
| `src/app/lib/{auth,pieces,movements,racks,inventory,products,supabase}/` | User + permissions; labels, scan queue, Spanish texts; Movimientos filters/periods/CSV; racks; manual counts; product administration (`docs/platform/phase-3b-handoff.md`) and its CSV/XLSX import (`products/import/`, `docs/platform/phase-3c-handoff.md`); Supabase clients and `allPages` |
| `src/app/lib/deployment/` | Which installation this build is (`NEXT_PUBLIC_*` settings, read only in `env.ts`, validated by `next.config.ts`) and its branding |
| `src/components/` | UI by section. `src/proxy.ts`: auth (`createAuthProxy` from `@rhino-automotive-glass/auth-ui`) |
| `supabase/migrations/` | Rhino production SQL, applied by hand; header says when |
| `supabase/module/`, `scripts/stock-db.sh` | The installable module and its installer (`platform.md`) |
| `tests/db`, `tests/api`, `tests/e2e`, `tests/stack` | Suites and the local Supabase they run on |
| `tests/app/`, `tests/serve.sh`, `tests/target/` | Test instances (origin, cookies, brand per installation) and the ownership-checked pre-provisioned target |
| `docs/deployment/` | Settings per installation, `*.env.example`, rollout, printed labels guide |
| `tests/standalone/` | Disposable customers A and B, equivalence, integrity, Access-ledger suites |

Sibling checkouts (read-only from here; never edit them): `../rhino-access` (roles, permissions,
registration API, the shared ledger contract), `../rhino-product-code-description` (Rhino Code's
`supabase/e2e/schema.sql` copy and `supabase/diagnostics/security-invariants.sql`, both used by `npm run test:db`),
`../brilliant-platform-database` (Phase 1C provisioner that pins Stock's files).

Next.js 16 differs from older versions (`src/proxy.ts`, not `middleware.ts`): before writing Next.js
code, read the matching guide in `node_modules/next/dist/docs/` (see `AGENTS.md`).

## Rules that protect production

| Rule | Why |
| --- | --- |
| `.env.local` points at **production**. For local work: `bash tests/db/run.sh --load` then `bash tests/serve.sh` (port 3100; customer A/B on 3201/3202 with `STOCK_STACK_DIR`). `tests/serve.sh` never reads an env file and refuses a busy port. | `npm run dev` reads and writes live data. |
| Production database: read-only queries only, no "test" rows. | Real stock; history cannot be deleted. |
| Migrations are applied in production **by hand in the Supabase SQL editor**, by the owner. Only when they explicitly ask you to run one: `supabase db query --remote=uzgomevojvzdzfunjhdr --yes --file <migration>` (Supabase MCP `execute_sql` is refused). **Never `supabase db push`.** | One Supabase project serves every Rhino app; push would touch their migrations. |
| App code that needs a new migration merges only after that migration is live in production. Check read-only first: `supabase db query --remote=uzgomevojvzdzfunjhdr --read-only "<sql>"`. | The merge deploys at once; the app would call tables, views and functions that do not exist yet. |
| Every build needs its installation's settings (Rhino: `docs/deployment/rhino.env.example`, with `NEXT_PUBLIC_AUTH_COOKIE_MODE=rhino-legacy`), in Vercel Production and Preview **before** the code that needs them merges. A new required setting: add it there first, and to every example. | Without them `next build` stops (`NEXT_PUBLIC_CUSTOMER_ID: is required`). Another cookie mode signs every Rhino user out. |
| Do not change Supabase settings, email templates, or the Rhino Access repo. | Shared by all Rhino apps. |
| Ask before push, pull request and merge. | Merging to `main` deploys production on Vercel. |
| Labels hold `<NEXT_PUBLIC_STOCK_URL>/p/<id>` (`src/app/lib/pieces/qr.ts`). Never change what Rhino prints (`https://stock.app.rhinoautoglass.mx/p/<id>`, same as `pieceUrl` in the pinned `labels.ts`), and never accept another installation's origin: Rhino ownership comes only from `NEXT_PUBLIC_CUSTOMER_ID=rhino`, never from the product source. | Rhino's are printed on real labels; another installation's numbers collide with ours. |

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
| `canView` | `view.inventory` and a role — Inventario, `/p/<n>`, contents of racks, lists of labels; Movimientos with `canConfirm` | every role |
| `canScan` | `scan.inventory` — Entrada, Mover, Salida | super_admin, admin, editor |
| `canPrint` | `print.labels` — print, reprint, cancel, correct | super_admin, admin, editor |
| `canManageRacks` | `manage.racks` | super_admin, admin |
| `canConfirm` | `approve.inventory` — confirm counts, Movimientos | super_admin, admin, quality_assurance |
| `canCreate` / `canAdjust` / `canDelete` | manual count rows | see README |

Only in standalone installations: `canManageProducts`, `manage.products` (super_admin, admin): `/productos` and
`/api/products`, over the database functions of `20261227000001`. The flag also needs
`stock_product_admin_capabilities()` to answer `can_manage`, so it is false on Rhino, without the migration and
on any error. It gives no inventory rights. Product routes answer through `answerProductChange`
(`src/app/lib/products/server.ts`), never `databaseError`, which drops the `details` of a refusal.
A file goes through `readProductFile` → `preview_stock_product_batch` → `confirm_stock_product_batch`, whole
or not at all: never one write per row, never a rule about products in the reader, never a value of the file
in a log. "Cancelar" in the review is `POST /api/products/import/discard`, and says so only after the server
answers. An import without an answer is kept with its request id (`import/pending.ts`): a definite refusal of its first
delivery forgets it; after a refusal of an uncertain one the app asks with discard, never by confirming again. The templates in `public/plantillas/` are written by `node scripts/import-templates.ts`.

A user with no role is shown as "Sin rol asignado" (`src/app/lib/auth/role.ts`), a failed lookup as "Rol no disponible"; never as a viewer. The database already gives them nothing. Seeing the inventory (`canView`) needs a role and `stock.view.inventory`; an individual denial wins over every role and no other permission gives it back (`20261228000002`, `docs/platform/security-model.md`, "Seeing the inventory"). When you add a read:

- SQL: a policy asks for both, an action's answer goes through `private.stock_scan_answer` / `stock_label_answer`; `security.sql` §10 fails otherwise.
- Route: `refuseInventory(user)` (401, 503, 403) and `privateJson`. A failed lookup of permissions (`isChecked` false) is 503, never a refusal nor an empty list.
- Page: `InventoryGuard` around it, `NoAccess` instead of it, and `Inventory` / `useInventoryTrust` for parts of a page that works without it. Never say "empty" or "0" to who may not see.
- In a component, state copied from props outlives `router.refresh()`: give it a `key` with the permission.

## How changes are made

**Pieces are written only by database functions.** The app reads `stock_pieces` / `stock_piece_events`;
every change is an RPC (`print_stock_labels`, `register_stock_piece` (print and place in one transaction),
`scan_stock_piece_in`, `apply_stock_scan_batch` (a reviewed group from `/escanear`, by the versions `check_stock_scans` gave), `pick_up_stock_pieces`, `put_down_stock_pieces`, `scan_stock_pieces_out`,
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

**Stock as a module.** New customers get Stock from `supabase/module/` through `scripts/stock-db.sh`;
every migration after the cut-off `20261220000001` applies to them too. So a new migration must also:

6. Work on both paths: touch only Stock objects, the Access contract and the product interface (a
   change for one product source is a guarded block in the migration: installed adapters are frozen).
7. Pass `npm run test:standalone:db -- customer-a` and `-- customer-b`, and `npm run test:equivalence`.
8. Never edit a migration (nor `baseline/stock.sql` or a product source) once any database applied it:
   the installer checks every applied file's SHA-256 and stops. Give the fix a newer version.

Never apply `supabase/module/` to the Rhino database, never rewrite a recorded checksum or ledger row
to make `verify` pass, and never define Access's shared ledger here. Details, commands and environments:
`platform.md`.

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
| `npm run test:builds` | Real builds: privileged or mismatched keys refused, valid settings built with only their own values | nothing |
| `npm run test:db` | SQL rules, permissions, two phones at once | Docker, Supabase CLI, `psql`, `../rhino-product-code-description` |
| `npm run test:api` | Routes, server on :3100 | same |
| `npm run test:e2e` | Playwright; a recorded video is the camera | same + Chrome |
| `npm run test:standalone:{db,api,e2e} -- customer-a\|customer-b` | Same suites on a module installation (A: Rhino-compatible products, B: standalone) | Docker, `../rhino-access` |
| `npm run test:integration` | Two customers isolated, real sign-ins, network guard | same |
| `STOCK_TEST_TARGET=<file> npm run test:target` | Read-only suites on an installation someone else provisioned, after ownership checks | a target file (`docs/platform/phase-2b-handoff.md`) |
| `npm run test:equivalence`, `test:prereq`, `test:later-migrations`, `test:pathb-undo` | Baseline = replay, refusals, upgrades, Path B rollback | same |
| `npm run test:product-upgrade [-- customer-a\|customer-b]` | A Phase 2 installation takes `20261227000001` and `20261228000001`: failures, resume, ledgers, customized grants | same + git history |
| `npm run test:view-upgrade [-- customer-a\|customer-b]` | A Phase 3 installation takes `20261228000002`: denied people before and after, failure and retry, ledgers | same + git history |
| `npm run test:integrity [-- customer-a\|customer-b]` | 35 ledger and source-integrity cases, on disposable copies of the files | same |
| `npm run test:access-ledger [-- customer-a\|customer-b]` | 17 cases: the shared ledger from Access's published contract, refusals, `ACCESS_LEDGER=off` | same |

Replay suites accept `STOCK_STACK_DIR=tests/standalone/legacy` (a separate disposable replay project,
ports 5963x) instead of `tests/stack`.

Independent lanes can run at the same time: the Rhino replay, customer A and customer B (own database, port
and build directory each). Suites of one lane share its database, and `test:integration` needs both A and B:
never at the same time.

Also `npm run lint`, `npx tsc --noEmit`, `npm run build` (with an installation's settings). The product search is real in every suite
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
| Hard-coding "Rhino Stock", a host or a cookie option; reading `process.env` elsewhere | `branding`, `pageTitle` and `installation` from `@/app/lib/deployment`; pass `installation.auth` to every client, the proxy, the callback and the auth screens. |
| `parseScannedPiece` for a scanned code, `pieceUrl` for a new label | `readScannedCode` and `labelUrl` (`src/app/lib/pieces/qr.ts`). The Platform pins `labels.ts`, `label-lists.ts` and `movements.ts` by hash: a change there needs a new reviewed Platform candidate. |
| A made-up anon key (`synthetic-anon`) in a test or build | `tests/app/keys.ts`: `project.ts` accepts only complete publishable or anon keys that fit the project URL. |
| Raw SQL or `resetRacks` in a `*.readonly` test | Those run on targets that must never change: destructive helpers live in `tests/api/fixtures.ts`, which refuses there. |
| Assuming `/` or `/racks?modo=salida` is a page | They redirect: `/` to Racks or Inventario, the old Salida to `/escanear`. |
| Trusting a spec's "Status" line | Specs record the decision; the code and migration headers say what is live. |
| Querying `product_codes` from new SQL or app code | `private.stock_product*` (SQL) or `search_stock_products` (app): standalone customers have no `product_codes`. |
| Fixing a released migration in place | A new migration; edited applied files fail `stock-db.sh verify` on every installed customer. |
| A suite that rebuilds a customer and carries on after the rebuild failed | Stop with its output (`set -e`; never swallow its exit status). |

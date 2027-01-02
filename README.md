# Rhino Stock

Rhino Stock keeps track of the glass in Rhino Automotive Glass's warehouses: what is on each rack, who
is carrying what, and what left and why. Every piece gets its own QR label, and people scan it with a
phone when it goes into a rack, moves, or leaves.

- Live at <https://stock.app.rhinoautoglass.mx> (the domain still needs its Cloudflare DNS record).
- Spanish interface, for phones in the warehouse and computers in the office.
- Not yet released to users.

How to use it, task by task: [docs/user-guide.md](docs/user-guide.md). A demo video script:
[docs/demo-video.md](docs/demo-video.md). For AI agents working on the code:
[.claude/skills/rhino-stock/SKILL.md](.claude/skills/rhino-stock/SKILL.md).

## The main ideas

| Word in the app | What it is |
| --- | --- |
| **Producto** | A product code from the Rhino catalog, such as `RQ00003GT`. Stored as `etiquetado`. |
| **Pieza** / **etiqueta** | One physical piece of glass and its label. The label number (`No. 000123`) is the piece's id. |
| **Área** | A zone of a warehouse that holds racks, such as `A` or `BODEGA EXTERIOR A`. |
| **Rack** | A shelf in an area, such as `A14`. Names are capitals, unique across all areas. Stored as `ubicacion`. |
| **En mano** | A piece someone has picked up and not yet put down. Shown with that person's email. |
| **Historial** | Everything that happened to a piece: who, when, from where, to where. |
| **Conteo manual** | The older way: a typed row "product, rack, units", counted twice by two people and confirmed. Still kept for glass that has no labels. |

### The life of a piece

```
           Entrada                 Levantar / Mover            Dejar
printed ───────────▶ in_rack ─────────────────────────▶ in_hand ──────▶ in_rack
(label printed,       (on a rack)                       (someone's hand;
 not used yet)            │                              another scan
                          │ Salida                       takes it over)
                          ▼                                  │ Salida
                    sold / broken ◀──────────────────────────┘

A free label can also be cancelled.
```

A piece is always in exactly one place: on one rack, in one person's hand, or out of stock. Moving
between warehouses works the same way: the pieces stay in the hand of whoever carries them until
somebody scans them into a rack or into their own hand.

## Sections

| Section | Address | What it is for | Who sees it |
| --- | --- | --- | --- |
| **Escanear** | `/escanear` | Scan up to 200 labels, review eligible pieces and confirm **Entrada**, **Mover** or **Salida**. Unselected pieces stay on the list. | Whoever scans |
| **Racks** | `/racks` | The warehouse map, area and rack management, individual registration and **Levantar piezas** for in-hand transfers. | Whoever scans or manages racks |
| **Etiquetas QR** | `/etiquetas` | Print labels in batches; lists of free labels and labels in use; correct a label's product, reprint, cancel. | Whoever prints |
| **Inventario** | `/lista-inventario` | Totals per product and rack: **Piezas con QR** and **Conteo manual**. | Everybody |
| **Productos** | `/productos`, `/productos/importar` | The catalog: search, add, edit, deactivate, import a CSV or Excel file ([instructions](docs/importar-productos.md)). Only in an installation with its own products (never Rhino). | Whoever manages products |
| **Movimientos** | `/movimientos` | The audit: every print, entry, move, hand-over, exit and correction, with filters and a CSV download. **En mano ahora** lists who holds what. | Whoever confirms counts |
| Piece page | `/p/<number>` | What a label's QR opens: the product, where it is, and its history. | Everybody signed in |

The header shows **En mano: N** on every page for anyone carrying pieces. The old
`/racks?modo=salida` link opens Escanear. A direct rack transfer records one movement per piece.

## Who can do what

Permissions come from Rhino Access (`stock.*`: role grants plus per-user overrides). Each is checked
three times: the page hides what is missing, the API refuses it, and the database refuses it again.

| Permission | Allows | Roles |
| --- | --- | --- |
| `view` | See what is in stock: contents of racks, lists of labels, Inventario and piece pages (manual counts: only your own). The other permissions do not include it | every role |
| `create` | Add a manual count row | super_admin, admin, editor |
| `adjust_inventory` | Change a manual row's product, place or count | super_admin, admin, editor, quality_assurance |
| `approve` | Confirm a manual row, see both counts, open Movimientos (each also needs `view`) | super_admin, admin, quality_assurance |
| `delete` | Delete a manual row | super_admin, admin |
| `print` (labels) | Print, reprint, cancel and correct labels | super_admin, admin, editor |
| `scan` | Scan pieces in, move them, scan them out | super_admin, admin, editor |
| `manage` (racks) | Add, rename, move and delete areas and racks | super_admin, admin |
| `manage` (products) | Add, edit, activate and deactivate products. Only registered in standalone installations; gives no inventory right | super_admin, admin |

Someone with no role in Rhino Access is shown as **Sin rol asignado** (never as a viewer) and sees no
pieces, history or counts: the database gives them no hierarchy level. A failed role lookup shows **Rol
no disponible**. An individual permission granted in Access still works for them (for example
`stock.scan.inventory`). Editing a confirmed manual row needs `approve` too, so editors cannot change it.
Denying `stock.view.inventory` to a person in Access hides the inventory from them, whatever their role, in the next
request and in pages already open. They can still scan, print and manage racks if they have those permissions, by number
and without being told what a piece is or where it was
([surfaces and permissions](docs/platform/security-model.md#seeing-the-inventory)).

## How it is built

- **Next.js 16** (App Router, React 19, Tailwind 4) on **Vercel**. Merging to `main` deploys production.
- **Supabase**, one project shared with the other Rhino apps (Access, Code, Origin, Plan, Catalog).
  Roles and permissions come from Rhino Access. Products come from `product_codes` (Rhino Code), read
  only through Stock's product interface (`private.stock_product*`, migration `20261220000001`).
- Stock is also an installable module for other customers, on top of a standalone Access database
  (Phase 1B): `supabase/module/`, `scripts/stock-db.sh`, docs in `docs/platform/`, evidence in
  `PHASE-1B-VERIFICATION.md`.
- Sign-in comes from `@rhino-automotive-glass/auth-ui`, shared by every Rhino app (invite-only, one
  session across `*.app.rhinoautoglass.mx`). `src/proxy.ts` uses its `createAuthProxy`.
- **One codebase, one app instance per installation** (Phase 2B). Each build is configured with
  `NEXT_PUBLIC_*` settings (customer ID, its Stock and Access origins, cookie mode, branding,
  Supabase URL and publishable or anon key), validated in `next.config.ts`: a build without them, or
  with a secret key or another project's key, fails. Rhino keeps
  its current sign-in, labels and name through an explicit compatibility configuration
  (`docs/deployment/rhino.env.example`). Settings: `src/app/lib/deployment/`, examples and rollout:
  `docs/deployment/`.

### Data

| Table | Holds |
| --- | --- |
| `stock_pieces` | One row per label: product, `status`, `ubicacion` (rack), `holder` (email, while in a hand). |
| `stock_piece_events` | The history: `action`, who (`actor`), when, `ubicacion`, `rack_antes`, `mano_antes`, `sin_escaneo`. |
| `stock_areas`, `stock_racks` | The rack list. `stock_pieces.ubicacion` references the rack name, so a rename carries the pieces along and a rack with pieces cannot be deleted. |
| `product_stock` | Manual count rows. |
| `stock_piece_counts` (view) | Pieces per product and place, for Inventario and the rack map. |

The app can only **read** the piece tables. Every change goes through a database function
(`print_stock_labels`, `register_stock_piece`, `scan_stock_piece_in`, `pick_up_stock_pieces`, `put_down_stock_pieces`,
`scan_stock_pieces_out`, `apply_stock_scan_batch`, `correct_stock_piece_product`, `reprint_stock_label`, `cancel_stock_label`).
Each one checks the permission, locks the pieces, and recognises a repeated request by its `scan_id`,
so a double tap or a lost answer never counts a piece twice, even with several phones scanning at once.

Apply `20270102000001_stock_scan_batch.sql` before releasing the batch scanner. The
`/api/pieces/batch` endpoint calls `check_stock_scans` for a read-only eligibility check, then
`apply_stock_scan_batch` on confirmation. The database locks and verifies all selected rows
before recording the group in Movimientos. A conflict leaves the entire group pending.

Manual counts are read through `stock_manual_counts()`. PostgreSQL masks each count independently and
assigns the second counter from the signed session. Base-table reads are limited to the row ID and
`updated_at`. Manual edits and approvals must include the exact timestamp of the row reviewed. A
conditional update protects against concurrent changes and returns HTTP 409 with the current masked row
on conflict.

The piece and batch printing routes compare `actor_id` with the signed-in user before writing. Screen
pickups also send `rack_id`, checked while the pieces are locked. New registrations print and place in
one transaction. Pending print IDs stay in the current tab per user until the print page opens.

Put-downs keep the pending list, destination and scan ID per user in the current tab. The database
stores the complete reply in `private.stock_put_down_requests` and rejects changed requests. Events
snapshot both rack IDs and areas. Returns resolve the most recent pickup by ID, even after a handover.
`stock_hand_pieces` provides the latest acquisition per held piece and `stock_hands` aggregates by holder.

### Where the code is

| Path | What |
| --- | --- |
| `src/app/<section>/page.tsx` | The pages. `src/app/api/` has the routes the pages call. |
| `src/app/lib/auth/` | The signed-in user and their permissions (`permissions.ts`). |
| `src/app/lib/pieces/` | Labels, scanning, the offline-safe scan queue, Spanish texts (`text.ts`). |
| `src/app/lib/movements/` | Movimientos: filters, periods (Mexico City time, `-06:00`), CSV. |
| `src/app/lib/racks/`, `src/app/lib/inventory/` | Racks and areas; manual counts. |
| `src/app/lib/products/`, `src/components/products/` | The catalog of a standalone installation ([hand-off](docs/platform/phase-3b-handoff.md)) and its file import, in `import/` ([hand-off](docs/platform/phase-3c-handoff.md)). |
| `public/plantillas/`, `scripts/import-templates.ts`, `scripts/xlsx-writer.ts` | The import templates and what writes them: `node scripts/import-templates.ts`. |
| `src/components/` | UI, by section. |
| `supabase/migrations/` | The SQL. Each file's header says when it was applied. |
| `supabase/module/`, `scripts/stock-db.sh` | Stock as a module for a new customer database (baseline, product sources, registration, checks). |
| `tests/standalone/` | Two disposable customer environments (A: Rhino-compatible products, B: standalone) and their tests. |
| `docs/platform/` | Module architecture, Access contract, product interface, security, migration strategy. |
| `docs/superpowers/specs/` | The design of each feature and the decisions behind it. |
| `DESIGN-GUIDELINES.md` | Layout and spacing rules shared with rhino-origin. |

The label size is `LABEL` in `src/app/lib/pieces/labels.ts` (60 × 30 mm). The QR code holds
`<NEXT_PUBLIC_STOCK_URL>/p/<number>` (`src/app/lib/pieces/qr.ts`); for Rhino that is
`https://stock.app.rhinoautoglass.mx/p/<number>`, exactly what `pieceUrl` printed, because it is on real
labels and must keep working. The scanner accepts only this installation's own label origin (Rhino:
also the printed Rhino origin) and refuses another installation's label before any lookup, even when
the number matches one of its own pieces: see `docs/deployment/legacy-labels.md`.

## Working on it

```bash
export NPM_TOKEN=$(gh auth token)   # the auth-ui package is on GitHub Packages (read:packages)
npm install
```

`.env.local` holds `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `NPM_TOKEN`. It points
at **production**, so `npm run dev` works on live data. From Phase 2B it also needs Rhino's
installation settings (`docs/deployment/rhino.env.example`, without `NEXT_PUBLIC_SITE_URL`); without them
the app refuses to start.
To work on local data instead:

```bash
bash tests/db/run.sh --load   # local Supabase with test users and products (needs Docker)
bash tests/serve.sh           # the app on http://localhost:3100, wired to that database
```

`tests/serve.sh` never reads an application env file: it runs Next.js with `NODE_ENV=test` (which
skips `.env.local`), refuses `.env`, `.env.test` and `.env.test.local`, takes every setting from
`tests/app/instance.ts`, binds to 127.0.0.1, builds into `.stock-test/<customer>-<port>/` and refuses
a port that is already in use. `STOCK_STACK_DIR=tests/standalone/customer-a` (or `-b`) serves a customer
environment on its own port (3201, 3202); several can run at once.

The test users are `<role>@example.test` (super_admin, admin, editor, quality_assurance, approver,
viewer, norole); their local-only password is in `tests/db/seed.sql`. `(cd tests/stack && supabase stop)`
stops the local database.

### Tests

```bash
npm test           # helpers, no setup
npm run test:db    # database rules, permissions, two phones at once
npm run test:api   # API routes
npm run test:e2e   # browser (Playwright), with a recorded video as the camera
npm run lint && npx tsc --noEmit && npm run build   # build: with an installation's settings
```

Pre-provisioned disposable targets (built by the platform, or by `tests/standalone/env.sh`), never
loaded, reset or reseeded, only the read-only suites, after a read-only ownership check:

```bash
STOCK_TEST_TARGET=/absolute/path/target.json npm run test:target   # see docs/platform/phase-2b-handoff.md
```

Product search (`/api/inventory/search`) is answered by the database (`search_stock_products`); the
tests use it for real, nothing is stubbed.

Standalone module (Phase 1B; two more local Supabase projects, ports 5961x and 5962x, plus a checkout
of `rhino-access` next to this repo that publishes `provisioningLedger` in `supabase/module.json`):

```bash
npm run test:standalone:db -- customer-b   # install Access + Stock, every DB suite (also customer-a)
npm run test:standalone:api -- customer-b  # API suite against that installation
npm run test:standalone:e2e -- customer-b  # browser suite against that installation
npm run test:prereq                        # refusals without Access / without the registry
npm run test:equivalence                   # Rhino replay vs module install, drift, determinism
npm run test:integration                   # two customers, real sign-ins, network guard
npm run test:later-migrations              # how installations take later migrations
npm run test:integrity                     # migration history and source-file integrity (35 cases)
npm run test:access-ledger                 # the migration ledger shared with Access (17 cases)
npm run test:product-upgrade               # an installation of the previous release takes product administration and its fixes
npm run test:pathb-undo                    # the rollbacks of 20261228000001, 20261227000001 and 20261220000001 (on tests/stack)
npm run db:stop -- customer-a && npm run db:stop -- customer-b
```

See `docs/platform/standalone-provisioning.md`.

The Rhino tests above use the local Supabase in `tests/stack`, never production. They need Docker, the Supabase
CLI, `psql`, Chrome, and `rhino-product-code-description` checked out next to this repo: its
`supabase/e2e/schema.sql` is a copy of production's structure. That copy is refreshed from production
now and then, so `tests/db/run.sh` first takes Stock out of it (`tests/db/without_stock.sql`) and then
applies every migration from `20261212000001` on. A new migration needs no change there, as long as its
objects have `stock` or `rack` in their names.

### Database changes

- Write a new file in `supabase/migrations/`, run `npm run test:db`, and apply it in production by hand
  in the Supabase SQL editor. **Never `supabase db push`**: the project is shared with other apps.
- Record in the file's header when it was applied.
- Every test load runs `security-invariants.sql` (in rhino-product-code-description): row level security
  on every table, a pinned `search_path` on every function, no function callable without signing in, and
  the `private` schema closed to the API. Stock's own functions are also `SECURITY DEFINER` with an empty
  `search_path` and run only for signed-in users.

### Releasing

`20261228000002_stock_inventory_view_permission.sql` (reads ask for `stock.view.inventory`) was applied in production on 2026-12-28,
before the app version that calls its two new functions was merged (`docs/platform/production-compatibility.md`).

`20261227000001_stock_product_admin.sql` (product administration for standalone customers) and
`20261228000001_stock_product_preview_discard.sql` (cancelling an import review) were applied in
production on 2026-12-28, in that order, before the app version that calls them was merged. In the Rhino database they
only add functions that refuse (`docs/platform/phase-3-fixes-handoff.md`).

`20261220000001_stock_product_interface.sql` was applied in production on 2026-12-20, before the
app version whose product search calls `search_stock_products` was deployed
(`docs/platform/production-compatibility.md`).

After `20261219000001_stock_integrity.sql`, apply `20261219000002_stock_movements_and_review.sql`
manually before the matching deployment. Have users finish pending moves first and reload open tabs
afterward. Earlier events lack verified rack IDs and areas. Choose a destination explicitly for pieces
already in hand when the migration runs.

Pull request → Vercel preview check → merge to `main` → production. The app has no CI of its own: run
the tests above before merging.

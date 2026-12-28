# Production compatibility (Path B: the existing Rhino database)

Rhino production keeps its current model: one shared Supabase project, Stock migrations applied by
hand in the SQL editor by the owner, never `supabase db push`, never the standalone baseline.

## State on 2026-12-20

| | |
|---|---|
| Production Stock catalog (read-only, metadata only, 2026-12-19) | 212 facts, identical to the repository replay through `20261219000002` — zero drift |
| `20261220000001_stock_product_interface.sql` | **Applied in production on 2026-12-20** (owner's request, `supabase db query --yes --file`). Checked read-only before (212 facts, no drift) and after: production's Stock catalog = the replay through `20261220000001` (218 facts); `search_stock_products` exists, `anon` cannot execute it |
| App change that needs it | `src/app/api/inventory/search/route.ts` now calls `search_stock_products` |

## What Path B changes

One migration, `20261220000001_stock_product_interface.sql`:

- adds `private.stock_product`, `private.stock_product_search` (Rhino adapter over `product_codes`),
  `private.stock_like_prefix`, `private.stock_check_product_reader`, `public.search_stock_products`;
- replaces `print_stock_labels` and `correct_stock_piece_product` with versions that read the product
  through the interface — same results, same errors (`P0002` for missing or non-active products);
- does not touch Rhino Code's tables, policies or triggers, any stored row, product UUIDs, codes,
  QR addresses, or Stock permissions.

Behaviour visible to Rhino users: the product search answers from the database instead of Rhino
Code's API (same rule: active codes starting with the text, by code; at most 50). Who may search:
users with create, adjust or print (everyone who can open a form with the search box); before, the
route accepted any signed-in user and forwarded their access token to Rhino Code.

## Order (followed on 2026-12-20)

1. Read-only check that production still matches (optional, metadata only, as done on 2026-12-19):
   `sed "s/:'scope'/'stock'/g" supabase/module/checks/catalog.sql > /tmp/catalog-stock.sql`, then
   `supabase db query --remote=<ref> --read-only --output-format json --file /tmp/catalog-stock.sql`;
   compare its lines with `tests/standalone/fixtures/catalog-rhino-before-20261220000001.txt`.
2. Apply `20261220000001` by hand in the SQL editor (or, only at the owner's explicit request,
   `supabase db query --remote=<ref> --yes --file …`). Never `db push`.
3. Confirm read-only: `SELECT to_regprocedure('public.search_stock_products(text,integer)') IS NOT NULL`.
4. Only then merge/deploy the app (merging deploys at once; the new search needs the function).
5. Record the date in the migration header.

## Rollback

Written in the migration header and **tested**: `npm run test:pathb-undo` runs the undo inside a
rolled-back transaction on the replay and gets back exactly the 212-fact catalog from before the
migration (= production today). Undo only together with going back to the previous app version
(which calls Rhino Code's API again).

## Product administration (`20261227000001`, applied on 2026-12-28)

Phase 3A adds one migration that Rhino also takes, because the app is one code base. On the Rhino
database it creates ten functions and grants seven of them to `authenticated`: 17 catalog facts (218 →
235), nothing changed, nothing removed, no table and no permission. All of them answer `unsupported`
or refuse, administrators included. Products stay Rhino Code's.

1. Production must match `tests/standalone/fixtures/catalog-rhino-before-20261227000001.txt` (218 facts;
   read-only check as in step 1 above).
2. The owner applies the file by hand, before merging any app version that calls its functions. The
   app of today does not call them, so the migration can go first and wait. The app of Phases 3B and 3C calls
   `stock_product_admin_capabilities()` only from `/productos` and `/api/products` on Rhino, and treats a
   missing function as "not administered here" (tested, `PHASE-3B-VERIFICATION.md`, `PHASE-3C-VERIFICATION.md`): the order stays, but a
   mistake in it, or an undo, does not break the other sections.
3. Undo: the ten `DROP FUNCTION` lines in the header, only with an app version that does not call them.
   `npm run test:pathb-undo` runs them and gets the 218 facts back, then undoes `20261220000001` too.

### Cancelling an import review (`20261228000001`, applied on 2026-12-28)

It goes right after `20261227000001`, by hand, before the app of Phase 3 merges. On the Rhino database it adds one
function that refuses everyone, `public.discard_stock_product_preview(uuid)`: 2 facts (235 → 237), nothing changed or
removed. Before it, the catalog must match `tests/standalone/fixtures/catalog-rhino-before-20261228000001.txt`. Undo:
the `DROP FUNCTION` line in its header, before those of `20261227000001`. Both were applied at the owner's request with
`supabase db query --yes --file`; the catalog, read-only, was 218 facts before, 235 after the first and 237 after the second,
each identical to the replay. [Phase 3 fixes](phase-3-fixes-handoff.md) has the hashes and the order.

## Compatibility tests

| Test | Proves |
|---|---|
| `npm run test:db` (replay incl. `20261220000001` + `tests/standalone/db/products_rhino.sql` + Rhino Code's security invariants) | migration applies on the Rhino schema; Rhino adapter; all existing DB rules |
| `npm run test:api`, `npm run test:e2e` (on the replay) | every route and screen, the search now real (no stub) |
| `npm run test:equivalence` | the Rhino replay and a Path A install with the `rhino` source have the same Stock catalog (allowlist: module ledger, legacy `service_role` grants) |
| `npm run test:pathb-undo` | rollback restores the catalog from before each of the three migrations |

All Path B tests use `tests/stack`, a local disposable copy built from Rhino Code's schema file and
synthetic data; no production data is copied anywhere.

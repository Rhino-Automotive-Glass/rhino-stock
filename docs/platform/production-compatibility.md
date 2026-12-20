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

## Compatibility tests

| Test | Proves |
|---|---|
| `npm run test:db` (replay incl. `20261220000001` + `tests/standalone/db/products_rhino.sql` + Rhino Code's security invariants) | migration applies on the Rhino schema; Rhino adapter; all existing DB rules |
| `npm run test:api`, `npm run test:e2e` (on the replay) | every route and screen, the search now real (no stub) |
| `npm run test:equivalence` | the Rhino replay and a Path A install with the `rhino` source have the same Stock catalog (allowlist: module ledger, legacy `service_role` grants) |
| `npm run test:pathb-undo` | rollback restores the pre-migration catalog |

All Path B tests use `tests/stack`, a local disposable copy built from Rhino Code's schema file and
synthetic data; no production data is copied anywhere.

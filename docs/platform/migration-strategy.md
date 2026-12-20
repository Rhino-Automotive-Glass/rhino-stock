# Migration strategy

## One history, two ways in

`supabase/migrations/` stays the single history of Stock's schema. It is never rewritten.

- **Rhino (Path B)** keeps applying each file by hand, in order, as today.
- **New installations (Path A)** start from `supabase/module/baseline/stock.sql`, a clean schema equal
  to the history up to and including its cut-off (`20261220000001`), and then apply every later file
  from `supabase/migrations/` exactly as Rhino does.

The baseline is not a dump: it was assembled from the migrations (final definitions only, function
bodies verbatim, Rhino-only objects left out) and is checked against the replay by catalog
fingerprint (`npm run test:equivalence`). Allowed differences are listed, with reasons, in
`tests/standalone/equivalence-allowlist.txt`.

## Writing a new Stock migration (after 20261220000001)

1. File `supabase/migrations/YYYYMMDDNNNNNN_name.sql`, with `BEGIN;` and `COMMIT;` each on a line of
   its own wrapping the whole file (the installer strips and re-wraps them to add the ledger row).
2. It must apply to **both** the Rhino database and a module installation: refer only to Stock objects,
   the Access contract, and the product interface — never to `product_codes` or `stock_products`
   directly (product changes go into both adapters: `products/*.sql` for Path A and a migration for
   Rhino).
3. Name new objects with `stock`/`rack`; explicit grants; `SET search_path = ''`; authorization in
   definer functions.
4. Tests: `tests/db/<feature>.sql`. `npm run test:db` (replay) and `npm run test:standalone:db`
   (both customers) must pass.
5. Run `npm run test:equivalence`. If the new migration changes the catalog, regenerate the expected
   files deliberately: `stock-db.sh catalog > supabase/module/expected/catalog-<source>.txt` on a
   freshly provisioned customer A (`rhino`) and B (`standalone`), and review the diff.
6. Rhino production: by hand, then the app (see [production compatibility](production-compatibility.md)).
   Module installations: `stock-db.sh install` applies it, oldest first, each file in its own
   transaction with its ledger rows (`private.stock_schema_migrations`, and
   `private.platform_migrations` when present).

## When to cut a new baseline

Only when replaying many migrations becomes a burden. A new baseline gets a new cut-off and a new
file name; installed databases keep their old baseline row (the installer refuses a changed baseline
file for an installed database: "baselines never change after release"). The previous baseline file
stays for reference until no supported installation needs it.

## Ledger and drift

| Check | Command | Detects |
|---|---|---|
| Installed files vs repository | `stock-db.sh install` (refuses a changed baseline or applied migration) | edited baseline or migration |
| Platform ledger vs Stock ledger | `checks/verify.sql` | missing/different Stock rows in `private.platform_migrations` |
| Live schema vs expected | `stock-db.sh drift` | any manual change to Stock objects |
| Path B vs production | read-only catalog (production compatibility, step 1) | drift on Rhino |

The installer also refuses when a migration already applied to that database has since been edited
(its sha256 differs from the ledger), as Access's provisioner does.

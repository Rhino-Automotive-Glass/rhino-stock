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
file name; installed databases keep their old baseline record, and the old file must stay in the
checkout unchanged for as long as any supported installation was built from it (the installer and
`verify` check the installed baseline's checksum against the file: "Installed baseline files never
change"). Never edit `baseline/stock.sql` of cut-off `20261220000001`.

## Ledger and drift

Record identifiers, kinds, names and checksum rules: [standalone provisioning → Migration history
and verification](standalone-provisioning.md#migration-history-and-verification) and the
[Phase 1C hand-off](phase-1c-handoff.md) (§4–§6).

| Check | Command | Detects |
|---|---|---|
| Installed files vs checkout | `stock-db.sh verify` (read-only); `install` refuses before any change | edited or missing baseline, installed product source or applied migration; duplicate, misnamed, malformed or out-of-order later files |
| Both ledgers, both directions | `checks/verify.sql` (database only) | missing, extra, duplicated, misnamed or wrongly kinded records; one-sided records; checksum or name conflicts with `private.platform_migrations` |
| Live schema vs expected | `stock-db.sh drift` | any manual change to Stock objects |
| Path B vs production | read-only catalog (production compatibility, step 1) | drift on Rhino |

A migration file is immutable once any database applied it: fix mistakes with a new migration. A
new file must carry a version newer than every applied one; an unapplied file behind an applied one
is refused as out of order rather than run late. `npm run test:integrity` (35 cases on both
customers) and `npm run test:later-migrations` exercise these rules on disposable copies of the
files; never edit an applied file to see the refusal.

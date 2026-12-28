# Stock as a platform module (Phase 1B)

Rhino Stock becomes a module that installs on top of a standalone Access database for any customer,
without Rhino Code, Origin, Catalog or Plan. Rhino keeps running exactly as before.

## Model

- **Siloed tenancy.** One Supabase project per customer. Access and Stock share that project's
  database, Auth and API. There is no `tenant_id`; isolation is the project boundary (own database,
  own Auth users, own JWT signing key).
- **Access is the core.** It owns roles, permissions, grants, the launcher (`connected_apps`) and
  the registration API. Stock never creates authorization of its own: it registers its 8 permission
  keys (9 with the standalone product source) through Access and asks `user_has_permission` at run time.
- **Stock owns inventory.** Tables, views, functions and triggers named `stock*` / `rack*`, plus the
  legacy `product_stock` (manual counts).
- **Products come through an interface.** Stock reads products only through
  `private.stock_product(uuid)` and `private.stock_product_search(text, integer)`. An installation
  chooses one adapter: `standalone` (Stock's own `public.stock_products`) or `rhino` (a read-only
  mapping of Rhino Code's `public.product_codes`). See [product interface](product-interface.md).

```
            customer project (one Supabase project)
 ┌──────────────────────────────────────────────────────────────┐
 │ Auth (users, own signing key)                                │
 │ Access core: roles, permissions, grants, connected_apps,     │
 │   user_has_permission(), registration API, platform ledger   │
 │        ▲ contract check + register.sql (create-only)         │
 │ Stock: stock_* tables/views/RPCs, product_stock, ledger      │
 │        │ product interface: private.stock_product*          │
 │        ▼                                                     │
 │ products: public.stock_products (standalone)                 │
 │        or public.product_codes  (rhino, Rhino Code's table)  │
 └──────────────────────────────────────────────────────────────┘
           ▲ PostgREST (authenticated JWT only)
     Stock app (Next.js) — /api/inventory/search → search_stock_products
```

## Two installation paths

| | Path A: new customer | Path B: existing Rhino database |
|---|---|---|
| Access | Phase 1A baseline + later migrations (its provisioner) | Rhino's existing Access history |
| Stock schema | `supabase/module/baseline/stock.sql` (cut-off `20261220000001`) via `scripts/stock-db.sh install` | `supabase/migrations/*` applied by hand, one by one, as always |
| Products | `standalone` or `rhino` adapter | Rhino adapter inside migration `20261220000001` |
| Permissions | `register.sql` through Access's API | Already registered by the historical migrations |
| Ledger | `private.stock_module_state`, `private.stock_schema_migrations` (+ `private.platform_migrations` rows) | None (Supabase migration history as today) |
| Later migrations | `stock-db.sh install` applies files after the cut-off, each in its own transaction | Applied by hand in the SQL editor, as today |

The baseline is **catalog-identical** to the Rhino replay through the same cut-off, apart from an
explicit allowlist (`tests/standalone/equivalence-allowlist.txt`: the module ledger, and legacy
`service_role` grants that the module does not give). So every later migration applies to both paths.
Proof: `npm run test:equivalence`.

## Repositories

| Repository | Role here |
|---|---|
| rhino-stock (this) | Stock module: `supabase/module/`, `scripts/stock-db.sh`, migrations, app |
| rhino-access | Access core (Phase 1A). Read-only from here: Stock reads its install plan, never edits it |
| rhino-product-code-description | Rhino Code. Only its schema copy is used, by the Path B test (`tests/db/run.sh`) |

## Files

| Path | What |
|---|---|
| `supabase/module/module.json` | Manifest: version, requirements, install order, configuration, provided objects, checks |
| `supabase/module/checks/access-contract.sql` | Read-only check of the Access contract; refuses with a list of what is missing |
| `supabase/module/baseline/stock.sql` | Clean Stock schema at cut-off `20261220000001` |
| `supabase/module/products/{standalone,rhino}.sql` | Product source adapters |
| `supabase/module/register.sql` | Registration through Access's API (create-only) |
| `supabase/module/checks/{verify,security,catalog}.sql` | Post-install verification, security invariants, catalog fingerprint |
| `supabase/module/expected/catalog-*.txt` | Expected Stock catalog per product source (drift detection) |
| `scripts/stock-db.sh` | Installer: `plan`, `check`, `install`, `status`, `verify`, `security`, `catalog`, `drift` |
| `tests/standalone/` | Disposable customer environments A and B, fixtures, suites, isolation test |

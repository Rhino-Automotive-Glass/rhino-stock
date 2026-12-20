# Product source adapters

Two implementations of the [product interface](product-interface.md). Exactly one is installed.

## `standalone` — `supabase/module/products/standalone.sql`

For customers without Rhino Code. Stock owns the catalogue.

```sql
public.stock_products (
  id uuid PK default gen_random_uuid(),
  sku text NOT NULL  -- trimmed, 1..64 chars; unique ignoring case (stock_products_sku_key on upper(sku))
  name text NOT NULL default '' (≤ 300),
  active boolean NOT NULL default true,
  barcode text       -- trimmed, 1..64; unique when present
  metadata jsonb NOT NULL default '{}' (object),
  created_at, updated_at timestamptz
)
```

- RLS on; **no** privileges for `anon`, `authenticated`, `service_role`: the app reaches products
  only through `search_stock_products` and the label functions.
- `private.stock_put_product(sku, name, active default true, barcode default null, metadata default '{}', id default null) → uuid`:
  owner-only upsert by code (case-insensitive), under an advisory lock. Keeps the stored spelling of
  an existing code; refuses to move a code to another id (`23505`); empty code → `22023`.
- A product referenced by any piece cannot be deleted (`23503`, trigger
  `stock_keep_referenced_product`); deactivate it instead.
- Search: `upper(sku) LIKE upper(prefix)` (index `stock_products_sku_prefix_idx`, active only) or an
  exact barcode.

Loading products is a provisioning step (owner/SQL). There is no import UI or importer in Phase 1B.

## `rhino` — `supabase/module/products/rhino.sql` and migration `20261220000001`

For installations that run Rhino Code in the same database (Rhino itself, Path B; or a future customer
with Rhino Code, Path A with `STOCK_PRODUCT_SOURCE=rhino`). A read-only mapping:

| Interface | `public.product_codes` |
|---|---|
| `id` | `id` |
| `sku` | `nullif(product_code_data ->> 'generated', '')` |
| `name` | `coalesce(description_data ->> 'displayName', description_data ->> 'generated', '')` |
| `active` | `status = 'active'` (archived and draft are inactive) |
| `barcode` | null |
| `metadata` | `{"source": "rhino", "verified": verified}` |

Search mirrors Rhino Code's own product search: active, code prefix, ordered by code. Rhino Code's
tables, policies and triggers are not touched. The guard refuses to install it without
`product_codes` and its columns.

The adapter bodies in `products/rhino.sql` are byte-identical to those in migration `20261220000001`,
so a Path A Rhino installation and the Rhino database have the same catalog (proved by
`npm run test:equivalence`).

## Choosing

| Installation | Source |
|---|---|
| New customer, no Rhino Code | `standalone` |
| Rhino database | `rhino` (migration, never the module) |
| Customer that also installs Rhino Code | `rhino`, installed after Rhino Code |

Switching source after install is refused by the installer (it would orphan piece → product links);
a migration between sources is future work.

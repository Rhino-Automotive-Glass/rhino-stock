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

### Product administration (since migration `20261227000001`)

The adapter file is frozen once installed, so what administrators do with products is an extension in
a migration, created only where the installation record says `standalone`. Signed-in people with
`stock.manage.products` use eight functions (`public.stock_product_admin_capabilities`,
`list_stock_products`, `create_stock_product`, `update_stock_product`, `set_stock_product_active`,
`preview_stock_product_batch`, `confirm_stock_product_batch`, and since `20261228000001`
`discard_stock_product_preview`); they, and nobody else, call the private
extension:

| Private object | What |
|---|---|
| `stock_product_plan(jsonb)` | The only validation: what the given rows would do to the products as they are |
| `stock_product_apply(…)` | The only writer; needs the lock on `stock_products` |
| `stock_product_admin_list / _save / _preview / _confirm` | The bodies of the public functions |
| `stock_product_version`, `stock_product_json`, `stock_product_digest`, `stock_product_hash`, `stock_product_answer` | Versions, answers without metadata, digests, repeated requests |
| `stock_product_admin_discard` | Withdraws one preview of the person who made it |
| `stock_purge_product_previews(limit)` | Deletes expired and cancelled previews; for the owner's scheduler |
| `stock_product_previews` | Checked batches waiting for confirmation: 30 minutes, five per person |
| `stock_product_requests` | Answers already given, by request id |
| `stock_product_changes` | Who changed what, when; read by the owner only |

Contract, limits, errors and examples: [Phase 3A hand-off](phase-3a-handoff.md); cancelling and clean-up:
[Phase 3 fixes](phase-3-fixes-handoff.md).

`private.stock_put_product` stays what it was, for the owner and the fixtures. It is not what
administrators use: its defaults clear the barcode and the metadata, and it writes even when nothing
changes. It waits for an administrator's open change; if that change created the same code, the helper
fails with `23505` and works when run again.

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

Products stay read-only here, for administrators too: the seven product administration functions exist
and answer `unsupported` (`55000`); the permission, the tables and the private extension are not
installed.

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

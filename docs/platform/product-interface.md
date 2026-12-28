# Stock product interface

Stock needs very little from a product catalogue: an id to keep on a piece, a code to print and
search, a name to show, and whether the product may still be picked. Phase 1B puts exactly that behind
two functions, so Stock no longer depends on Rhino Code.

## Contract

```sql
private.stock_product(p_id uuid)                          -- one product, any state
private.stock_product_search(p_query text, p_limit integer) -- active products for a search
RETURNS TABLE (id uuid, sku text, name text, active boolean, barcode text, metadata jsonb)
```

| Column | Meaning | Rules |
|---|---|---|
| `id` | Stable product id stored on pieces (`stock_pieces.product_code_id`) | never reused for another product |
| `sku` | The product code, as text | numeric, alphanumeric and leading zeros kept as typed (`000123` ≠ `123`) |
| `name` | Display name | may be empty |
| `active` | May be offered and printed | inactive products stay readable by id |
| `barcode` | Optional | standalone: unique when present; Rhino: always null |
| `metadata` | Free JSON object | Rhino: `{"source": "rhino", "verified": …}` |

Behaviour every adapter must keep:

- `stock_product` returns 0 or 1 row; a missing id is "no row", not an error.
- `stock_product_search` returns only active products, code **prefix** match ignoring case (LIKE
  wildcards escaped with `private.stock_like_prefix`), ordered by code, at most `p_limit` rows.
  The standalone adapter also matches an exact barcode.
- Both are `STABLE`, `SET search_path = ''`, not `SECURITY DEFINER`, and executable by nobody but
  their owner: only Stock's definer functions call them.

## Who calls it

| Caller | Use |
|---|---|
| `public.print_stock_labels` | `SELECT sku … FROM private.stock_product(id) WHERE active` — missing or inactive → `P0002` |
| `public.correct_stock_piece_product` | same lookup |
| `public.search_stock_products(p_query, p_limit default 20)` | the app's search; requires a signed-in user with `stock.create.inventory`, `stock.adjust_inventory.inventory` or `stock.print.labels` (`private.stock_check_product_reader`, else `42501`); query 1–64 characters after trimming (`22023`); limit clamped to 1..50; returns `(id, code, description, verified)` |

Pieces keep their own copy of the code (`stock_pieces.etiquetado`), so labels, counts and history do
not change when a product is renamed or deactivated.

The interface only reads. Changing products is not part of it: that is an extension of the standalone
adapter with its own functions and permission ([adapters](product-source-adapters.md)), and
`search_stock_products` did not change for it.

## Configuration and failure

The source is chosen once, at install: `STOCK_PRODUCT_SOURCE=standalone|rhino`. There is no default
and no fallback. The baseline creates both functions as **stubs that raise**
`55000 Stock product source is not configured`; the chosen adapter replaces them in the same
transaction. If an installation somehow has no adapter, the app answers the search with **503** and
"La búsqueda de productos no está configurada en esta instalación…" — it never calls Rhino Code
(tested: `tests/api/products.test.ts`, last test). The app has no Rhino Code URL anymore.

## Search in the app (`GET /api/inventory/search`)

`q` (required, trimmed, 1–64), `limit` (optional, digits, clamped 1..50, default 20). 401/307 signed
out; 403 without create/adjust/print; 400 with a Spanish message for bad input; 503 when not
configured. Answer: `{ results: [{ id, code, description, verified }], count, query }` — the shape the
search box already read from Rhino Code. No token leaves the server; nothing outside the
installation's own Supabase is called.

## Numeric codes vs piece numbers (Etiquetas and Movimientos search)

A customer's codes may be numeric, so "123" is ambiguous. Minimal rule, same in both screens
(`parseLabelSearch`, `src/app/lib/pieces/label-lists.ts`):

| Typed | Means |
|---|---|
| `No. 123`, `no 000123` | piece 123 only |
| `123`, `000123` | piece 123 **or** products whose code starts with those digits (zeros kept) |
| `0`, or more than 15 digits | products whose code starts with those digits (no such piece) |
| anything else | part of a product code |

Rhino codes start with letters, so for Rhino the digits still find only the piece. One PostgREST
filter on the piece: `id.eq.N,etiquetado.ilike.<digits>*` (`pieceOrCodePrefix`).

## Shared platform module?

Not now. The interface is Stock's (Access's hand-off agrees). If a later phase builds a shared
product catalogue, it can implement these two functions as a third adapter without touching Stock.

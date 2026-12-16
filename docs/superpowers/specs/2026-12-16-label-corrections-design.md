# Etiquetas: free and assigned labels side by side, and correcting a label's product

Asked by the user on 2026-12-16 ("improve the etiquetas section as a product design expert"). Calls I made are marked **(call)**; everything else the user decided or approved in the conversation.

## Why

A label is tied to its product from the moment it is printed, and today nothing can change that product. A label printed for RQ00003GT and stuck on a piece of RS00170GT can only be caught by reading the scan question at the rack. If somebody answers "Sí", the stock counts one RQ00003GT too many and one RS00170GT missing, and the app has no way to fix it. The user also wants to see, in Etiquetas, which labels are still free to use and which are already on a piece.

## What the user decided

- Labels stay tied to their product. Printing still starts with Producto and Cantidad. (Printing labels with no product was considered and dropped: with nothing printed on the sticker, a wrong product could not be spotted by looking at the piece.)
- A label's product can be corrected.
- Etiquetas shows two lists side by side:
  - **Libres para usar**: printed, not yet on a piece in a rack (status `printed`; today's "Impresas sin escanear").
  - **Asignadas**: on a piece in a rack (status `in_rack`), with its rack.
  - Sold, broken and cancelled labels are in neither list. A piece's own page still shows its history.
- Correcting happens in two places:
  1. **From the label**, in Etiquetas or on the piece page (`/p/<id>`, where the phone lands after scanning the QR with the camera).
  2. **At the rack**: the scan question "¿Agregar RQ00003GT No. 000123 al rack A14?" gets a third answer, "Es otro producto". The person picks the right product, and the piece is corrected and added in one step.
- Who may correct: the people who print. That means super_admin, admin and editor (`stock.print.labels`). Editors are the ones at the rack, and every correction is recorded in the history.

## Design

### Etiquetas page (`/etiquetas`)

```
Etiquetas QR
[Producto ____________] [Cantidad 1] [Imprimir]
[Buscar número o producto ______]
Libres para usar (12)           | Asignadas (148)
RQ00003GT · 3                   | RQ00003GT · 2
 [000092] [000093] [000094]     |  [000081 A14] [000082 B35]
RS00170GT · 9  …                | …
```

- The print form becomes one compact row above the lists. Its behavior is unchanged: same batch rules, and it goes to the print page.
- Both lists are grouped by product, most labels first, as in the rack window. Each label is a chip with its number; in Asignadas the chip also shows the rack. Counts are in the headings.
- On a computer the lists sit side by side. On a phone they become two tabs, Libres and Asignadas, with their counts **(call: two columns of chips do not fit 390 px)**.
- Search by label number (`123` or `000123`) or product code filters both lists. It must find any label, not only the ones loaded on the page **(call: Asignadas grows with the stock; load a capped number per list, show "y N más" per product, and search on the server)**.
- Clicking a chip opens the label in a window: number, product shown large, status (free, or in rack X), printed date. Actions:
  - **Reimprimir**: the existing reprint, which goes to the print page.
  - **Corregir producto**.
  - **Cancelar**: free labels only, as today.
  - **Ver historial**: link to `/p/<id>`.

### Correcting a product

- The window shows the current product, a Producto search (the catalog search used everywhere), and the button "Corregir a RS00170GT". Choosing the same product does nothing.
- Once saved, the sticker still shows the old code. The app says so ("La etiqueta impresa dice RQ00003GT: reimprímela") and goes straight to printing that label again: same number, same QR **(call)**.
- Allowed for free labels and for labels in a rack. Not for sold, broken or cancelled ones **(call: those no longer count in stock; their history stays as it was)**.
- The piece page gets the same "Corregir producto" for people who print, and its history shows "Producto corregido: RQ00003GT → RS00170GT", with who and when.
- Inventario's "Piezas con QR" counts and the Racks page follow by themselves: they read the label's current product.

### At the rack (Registrar, Entrada)

- The scan question gets a third button, "Es otro producto". It opens the product search inside the same dialog, with "Corregir y agregar a A14".
- The button also shows when the product lookup took too long and the question shows only the number.
- After saving, the scanned list line reads like "✓ No. 000123 corregida a RS00170GT, en A14. Reimprime su etiqueta", with a Reimprimir link **(call)**.
- Correcting and adding is one request. Sent twice it changes nothing more, like the register request.

## Database (SQL the user runs by hand)

- `stock_piece_events.action` allows `'corrected'`.
- `stock_piece_events` gets two nullable columns: `etiquetado_antes` (the product before) and `etiquetado` (the product after). Both are filled only for corrections **(call: names follow the table's Spanish columns)**.
- New function `public.correct_stock_piece_product(p_piece_id bigint, p_product_code_id uuid, p_scan_id uuid)`:
  - SECURITY DEFINER, `search_path = ''`, and `private.stock_actor('print', 'labels')` like the other label functions.
  - It locks the piece. The same `p_scan_id` sent again answers like the first time.
  - Unknown piece → `unknown`. Sold, broken or cancelled → refused (`not_correctable`). Same product → `unchanged`, with no event. Product missing or archived in `product_codes` → error, as in printing.
  - Otherwise it updates `product_code_id` and `etiquetado` and records a `corrected` event with both products.
- Grants as for the other functions: execute for `authenticated` only.
- Tests in `tests/db` like the existing ones: permissions per role, repeat-safe, refused statuses, event recorded.

## API

- `POST /api/labels/[id]/correct` `{product_code_id, scan_id, rack?}`:
  - Needs the print permission.
  - With `rack` it also needs the scan permission and a rack from the list (409 otherwise, nothing changed). It then corrects and scans in, with a placing id derived from `scan_id`, as `/api/pieces/register` does.
  - Spanish messages as elsewhere.
- Lists for Etiquetas come from `stock_pieces` (`printed` and `in_rack`), grouped in code.

## Rollout

1. The user runs the SQL by hand (never `supabase db push`). I verify it read-only.
2. Merge and deploy. The app must not offer correcting before the function exists, so the SQL goes first.

## Left to the builder

The exact caps per list, chip styling (reuse the rack window's chips), and test names. Copy is in Spanish, "tú", matching the app.

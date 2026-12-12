# QR labels and scanning for Rhino Stock

Status: approved by the owner on 2026-12-12. Nothing is built yet.

Items marked **(call)** are the designer's choice, not something the owner asked for.

## Why

Glass is cut and bent, checked against its Origin spec sheet, and stacked on a rack. Today someone types "RQ00003GT, rack a14, 6 units", so the list depends on people counting and typing correctly. The owner wants a QR label on every new piece, and one person walking the racks with a phone to keep track of what is in the warehouse.

## Goals

- Print a label with its own number for every piece that passes the spec check.
- Scan pieces into a rack with a phone camera, without typing the product.
- Warn when a piece that is already in stock is scanned again, and do not count it twice.
- Scan a piece out when it is sold, so stock goes down.

## Non-goals

- Customers, prices, invoices or delivery notes.
- Updating `products.stock`, the number other Rhino apps use.
- Labelling the glass already on the racks. It keeps its typed count.
- Working without any connection (see Connection).

It fails if people stop trusting the count: a scan shown as saved that was not, a false duplicate alert, or neighbouring glass marked as sold by accident.

## Who can do what

Two new Rhino Access permissions, each granted to super_admin, admin and editor **(call: new permissions, because QA has `adjust_inventory` and must not be able to add stock)**:

| Permission | Allows |
| --- | --- |
| `stock.print.labels` | Print, reprint and cancel labels |
| `stock.scan.inventory` | Scan in, move, scan out, return to stock |

QA, approver and viewer can see pieces but not change them. One person can be given either permission in Rhino Access without a code change.

## Approaches considered

- **A. Rhino Stock prints the labels (chosen by the owner).** The person who just checked the glass picks the product, so scans need no typing. Needs a printer near the check.
- **B. Pre-printed blank numbered stickers.** No printer, but the warehouse person must identify each glass on its first scan, and a wrong choice puts the wrong product in stock.
- **C. Automatic labels from Rhino Plan.** No picking, but Plan tracks jobs rather than pieces, so two apps change. Can be added on top of A later.

## How it works

### 1. Print labels (`/etiquetas`)

Pick the product with the existing product search, type how many pieces (1 to 100), press **Imprimir**. Each piece gets the next number.

```
┌──────────────────────────────┐
│ ▓▓▓▓▓▓▓   RQ00003GT          │
│ ▓ QR  ▓   No. 000123         │
│ ▓▓▓▓▓▓▓   12 dic 2026        │
└──────────────────────────────┘
```

- The QR holds `https://stock.app.rhinoautoglass.mx/p/123`, so the phone's normal camera also opens that piece's page. The scanner reads only the number **(call)**.
- Printing uses the browser's print dialog, so any printer installed on the computer works. Default label 60 × 30 mm with a 24 mm QR; the size is one setting **(call)**.
- A damaged label is reprinted with the **same** number. A misprint can be cancelled only if it was never scanned.
- The page lists labels printed but never scanned: glass that was made and has not reached a rack.

### 2. Scan in (`/escanear`, Entrada)

```
┌────────────────────────────┐
│ [ Entrada ]   Salida       │
│ Rack: A14        Cambiar   │
│ ┌────────────────────────┐ │
│ │        (camera)        │ │
│ └────────────────────────┘ │
│ ✓ RQ00003GT No. 000123     │
│ ✓ RQ00003GT No. 000124     │
│ ⚠ No. 000123 ya está en A14│
└────────────────────────────┘
```

Choose the rack once, from the racks already in use or by typing a new one, then scan piece after piece. Each scan is saved at once, with one sound for added and a different one for an alert.

| The scanned piece is | Result |
| --- | --- |
| Printed, never scanned | Added to this rack |
| Already in this rack | **Alert: already in stock**, with rack, date and who scanned it |
| Already in another rack | Same alert, plus a **Mover a este rack** button |
| Sold or broken | Alert, plus a **Regresar al stock** button |
| Cancelled, or not one of our labels | Alert, nothing saved |

The alert stays until the person closes it, and scanning pauses meanwhile.

The camera reads the same label many times per second. A label still in view counts as one scan. It counts as a new scan after it has been out of view for 1.5 seconds **(call)**. Without this, every piece would raise a false duplicate alert.

### 3. Scan out (`/escanear`, Salida)

Choose **Vendida** or **Rota**, scan the pieces into a list, check it, then press **Registrar salida (6)**. Nothing leaves the stock before that press, because stacked labels sit close together and a wrong one is easy to catch **(call)**.

- A piece that is already sold or broken raises an alert and is not added to the list.
- A piece that was printed but never scanned in is flagged, and can still be marked as sold.
- The list is saved as a whole. If another phone changed one of the pieces meanwhile, nothing is saved and that piece is flagged.
- Sold pieces are kept with who and when. They are never deleted.

### 4. See the stock

`/lista-inventario` gets two tabs **(call)**: **Piezas con QR**, grouped by product and rack with the number of pieces, and **Conteo manual**, today's list unchanged. `/p/<number>` shows one piece and its history.

Scanned counts are visible to every role. The blind double count applies only to the manual list, because a scanned piece is not an estimate **(call)**.

When old glass gets labelled, print labels for it, scan it in, and lower or delete its typed row. The app does not do that automatically.

## Data

- `stock_pieces`: `id` (the label number), `product_code_id`, `etiquetado` (the product code as printed), `status` (`printed`, `in_rack`, `sold`, `broken`, `cancelled`), `ubicacion`, `batch_id`, `created_by`, `created_at`, `updated_at`. `ubicacion` is set only while `in_rack`.
- `stock_piece_events`: one row per action (printed, reprinted, scanned in, moved, sold, broken, returned, cancelled), with who, when, rack and a `scan_id`. Rows are only ever added.

`product_code_id` has no foreign key, so Rhino Code can keep managing its products freely; `etiquetado` keeps the label readable **(call)**.

Every role can read both tables. Nobody can write to them directly, not even through Supabase: changes go only through database functions that check the permission, lock the piece, apply the table above and add the event. This is what stops two phones from adding the same piece at the same moment. The functions are `SECURITY DEFINER` with a fixed `search_path`, no access for `anon`, and the actor taken from the signed-in session, like the ones Rhino Access already uses.

Rack names are stored trimmed and in capitals, so `a14` and `A14` are one rack.

## Connection

There is Wi-Fi at the racks (confirmed by the owner). Scanning needs a connection, because only the database knows whether a piece is already in stock. If a save fails, the scan stays in the list in red as **No guardado** and retries by itself while the page is open; it is never shown as added. Each scan carries its own `scan_id`, so a retry of a scan that did reach the database returns the original result instead of a false duplicate alert.

Phones on Telcel often cannot reach the Rhino apps today because of the Vercel addresses in DNS. That has to be fixed before people rely on this.

## Technical notes

- Scanning: `barcode-detector` (ponyfill), because the browser's own detector cannot be relied on for iPhones. Its `.wasm` file loads from a public CDN by default; serve it from this app instead.
- Labels: `qrcode`, SVG made on the server, error correction Q, four-module margin.
- The camera and sound need a tap to start, so the page opens with **Empezar a escanear**. Denied camera access shows how to allow it, and the number can always be typed by hand.
- API routes follow the current pattern: permission check first, 401/403/404, Spanish messages, no raw database errors.

## Testing

- Database: every role, every status in the table, two simultaneous scans, repeated `scan_id`, and direct writes refused, on a throwaway local Supabase.
- Scanner: the in-view rule as a plain function with its own tests; the page in Chrome with a recorded video as the camera.
- Real labels: an iPhone and an Android, on curved glass, at a rack, before everyone starts using it.

## Rollout

1. SQL by hand: tables, functions and the two permissions. Nothing visible changes.
2. Deploy printing. Print a few test labels, check them with a phone's normal camera, then cancel them.
3. Deploy scanning in, then scanning out. Try both on real pieces first: a scanned label can no longer be cancelled, so test labels would stay in the history.

Each merge to `main` deploys Rhino Stock to production.

## Open

- Label printer model. Not blocking: it only sets the label size. Labels should be plastic (polypropylene or polyester) with thermal-transfer printing; plain thermal paper fades.

## Later

Automatic labels from Rhino Plan, QR codes on the racks themselves, linking a sale to a customer.

## Left to the builder

Exact layout within `DESIGN-GUIDELINES.md`, function names, how the work is split into pull requests, and the retry timing.

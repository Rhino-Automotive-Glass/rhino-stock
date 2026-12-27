# Rhino Stock user guide

How to do each job in Rhino Stock. The app is in Spanish; button and screen texts are quoted exactly as
they appear. What you see depends on your role (see "Who can do what" in the [README](../README.md)).

## Signing in

Open <https://stock.app.rhinoautoglass.mx> and sign in with the email and password of your Rhino account
(the same one as the other Rhino apps). Accounts are by invitation; there is no sign-up.

The bar under the header has the sections you can use: **Racks**, **Etiquetas QR**, **Inventario**,
**Movimientos**. If you are carrying pieces, the header shows **En mano: N** on every page; tap it to go
to Mover.

## Racks: the warehouse map

**Racks** shows every area with its racks, and how many labelled pieces each rack holds.

- **See what is in a rack:** tap it. A window lists each product with its label numbers (each one links
  to the piece), plus any manual count rows for that rack. With a mouse, hovering shows a summary.
- **Find a product:** type its code in "Buscar un producto, ej: FW04491". The racks that hold it stand out.
- **"Cómo leer los racks"** explains the drawing.

### Managing areas and racks (super_admin, admin)

- **"Agregar área"**: a new zone, such as "Bodega 1".
- **"Agregar racks"**: one or several at once, separated by commas: `A15, A16, A17`. All of them are
  added, or none if one already exists (the message says which).
- **"Editar rack"**: rename it or move it to another area. Its pieces follow the new name; their history
  keeps the old one.
- **"Eliminar rack"** / **"Eliminar área"**: only when empty.

Names are saved in capitals, up to 40 characters, and no two racks share a name, even in different areas.

## Entrada: putting pieces into a rack

In **Racks**, tab **Entrada**, tap the rack on the map, then **"Agregar piezas a A14"**.

**A new piece with no label yet — "Pieza nueva":** type the product code, pick it from the list, and tap
**"Registrar e imprimir etiqueta"**. The label is printed and the piece is placed in that rack in one step.
The print page opens. Its back button returns to the same rack.

If the connection drops before the print page opens, return to that rack in the same browser tab
and tap **"Retomar impresión"**. This also works for batches in Etiquetas QR. Keep the tab open
until printing resumes. On a shared phone, sign back in with the original account first.

**A piece that already has a label — "¿Ya tiene etiqueta?":** point the camera at the QR code, or type the
label number. The phone beeps and asks **"¿Agregar RQ00003GT No. 000123 al rack A14?"**:

- **"Sí"** adds it.
- **"Es otro producto"**: the label was stuck on the wrong product. Pick the right one and tap
  **"Corregir y agregar a A14"**: the label is corrected and the piece added in one step.
- **"Cancelar"** adds nothing.

Each scan appears in a list with ✓ when it is saved. A scan is never counted twice:

| What you see | What it means |
| --- | --- |
| "No. 000123 ya está en A14" | It is already in this rack. Nothing changes. |
| "No. 000123 ya está en B35" + **"Mover a A14"** | It is recorded in another rack. Move it only if it really is here. |
| "… ya salió del stock (vendida)" + **"Regresar al stock"** | It was scanned out. Return it if it came back. |
| "La etiqueta … está cancelada" / "… no existe" | Do not use this label. |
| "… No guardado …, se reintentará solo" | No connection. The app keeps it and retries; do not close the page ("Hay piezas sin guardar"). |

If somebody is carrying the piece (it is in their hand), scanning it in Entrada puts it down in this rack
without asking.

## Mover: moving pieces

Every move goes through a person's hand: you pick pieces up, carry them, and put them down. You do not
need to know where they are going when you pick them up.

**Pick up by scanning:** tab **Mover**, then scan the pieces. Each one goes into your hand ("✓ … levantada
de A14"). No question is asked.

**Pick up from a rack (a few pieces or the whole rack):** in **Mover**, tap the rack, tap the pieces you
take, or **"Todas (N)"**, then **"Levantar N piezas"**. For more than 200 pieces, use
**"Primeras 200"** and repeat in batches.

**Put down:** your hand shows "En mano: N piezas". Tick the ones you are leaving (up to 200 are
ticked by default), tap the rack on the map, and tap **"Dejar N piezas aquí"**. **"Regresarlas a su rack"** puts them
back where each one came from, even after a rename. If the original rack was deleted or cannot be
identified, the piece stays in your hand. Pick a destination on the map.

If you lose the response, tap **"Reintentar movimiento"** to check the same pieces and destination
before moving anything else. The pending move survives a reload in the same browser tab.

**Between warehouses or between people:** the pieces stay in your hand while they travel. Whoever receives
them scans them: in **Mover** they pass to that person's hand ("tomada de …"), in **Entrada** they go
straight into the chosen rack. Pieces that never arrived still show in the sender's hand, with the time.

If a scan says "… está en la mano de …" from a rack window, somebody else picked it up first; nothing
changes. "… todavía no está en un rack" means the label was never registered: use Entrada.

## Salida: pieces that leave

Tab **Salida**: scan the pieces that leave (they can be in a rack or in a hand), check the list ("Quitar"
removes one), answer **"¿Por qué salen?"** with **"Vendida"** or **"Rota"**, and tap
**"Registrar salida (N)"**. Salida beeps like Entrada, backwards.

## Etiquetas QR: printing and fixing labels

**Print a batch:** type the product, pick it, set **Cantidad** (up to 100), **"Imprimir"**. The print page
shows the labels at 60 × 30 mm; print them from the browser on the label printer.

The page lists:

- **"Libres para usar"**: printed, not yet on a piece in a rack.
- **"Asignadas"**: on a piece in a rack or in somebody's hand ("en mano").

Search by label number (`123` or `000123`) or product code. Tap a label to:

- **"Reimprimir"**: a damaged label, same number.
- **"Corregir producto"**: the label says the wrong product. Recorded in the history with both products.
- **"Cancelar"**: free labels only; it can never be used again.
- **"Ver historial"**: the piece page.

## The piece page

Scanning a label with the phone's normal camera opens this Stock's own address followed by `/p/<number>`
(for Rhino, `stock.app.rhinoautoglass.mx/p/<number>`, as always): the
product, where the piece is now (rack, hand, or out), and its full history: printed, entered, moved, taken,
sold, corrected, with who and when.

## Inventario

- **"Piezas con QR"**: totals per product and rack from the labelled pieces, for example "5 piezas en
  racks, 2 en mano".
- **"Conteo manual"**: typed rows for glass that has no labels. Two people count each row independently
  ("Ingresa tu conteo independiente"); you see only your own count. super_admin, admin and QA see both,
  are warned when they differ ("Los dos conteos no coinciden"), and tick the row to confirm it. A
  confirmed row can only be changed by them. If the row changes while you review it, check the
  refreshed values before trying again. For edits, close the editor and reopen the updated row.

## Movimientos: the audit (super_admin, admin, QA)

Everything that happened to labelled pieces, newest first, grouped by day (Mexico City time).

- **"En mano ahora"**: who is carrying what, since when. A card turns red after 24 hours. Tap it to see
  that person's movements.
- **Period**: Hoy, 7 días (the default), 30 días, or Fechas (from–to).
- **Filters**: Acción (Entradas, Movimientos, Salidas, Etiquetas), Área, Rack, Persona, and a search by
  label number or product. Rack and area names reflect the time of the event. Older entries without
  an area show **"área desconocida"**.
- **"Ver más antiguos"** pages back; **"Descargar CSV"** downloads what the filters show (up to 10,000
  rows) for a spreadsheet.

Manual count rows have no history and are not in Movimientos.

# Rhino Stock user guide

How to do each job in Rhino Stock. The app is in Spanish; button and screen texts are quoted exactly as
they appear. What you see depends on your role (see "Who can do what" in the [README](../README.md)).

## Signing in

Open <https://stock.app.rhinoautoglass.mx> and sign in with the email and password of your Rhino account
(the same one as the other Rhino apps). Accounts are by invitation; there is no sign-up.

The sidebar on large screens (navigation under the header on phones) has the sections you can use: **Racks**, **Etiquetas QR**, **Inventario**,
**Movimientos**, and **Productos** where the company keeps its own catalog (see below). If you are carrying pieces, the header shows **En mano: N** on every page; tap it to go
to your in-hand list. If you can scan, **Escanear** is available from any page.

### If your account cannot see the inventory

An administrator can take away the permission to see the inventory and leave the others. Then **Inventario** and
**Movimientos** are not in the bar, and no screen says what a piece is, where it is or how many there are. It is said as
"Tu cuenta no puede ver el inventario": it does not mean that the warehouse is empty. What you do have still works, by number:

- **Racks:** the map has the racks without their contents. Choose one to add pieces, or to put down the ones in your hand. To pick
  a piece up, scan it. A rack can be renamed, but not deleted: that needs seeing that it is empty.
- **Etiquetas QR:** print new labels as always. To reprint, correct or cancel one, type its number and tap **"Abrir"**.
- **A QR code** opens a page with the number only.

It takes effect without signing in again, and so does giving it back: go to another tab and return, or reload. If the screen says
**"No se pudo comprobar tu acceso al inventario"**, the connection failed and nobody took anything away: tap **"Reintentar"**.

## Escanear

Choose **Escanear**, then **Empezar a escanear**. Scan one label after another or type the label
number and tap **Agregar**. The list holds up to 200 unique labels in scan order. **Cancelar escaneo**
turns off the camera and keeps the list. **Quitar** removes a label from the list without changing stock.

Choose an action below the list. Its count tells you how many pieces qualify.

| Action | Pieces you can select | Before confirming |
| --- | --- | --- |
| **Entrada** | New labels that have never entered stock | Choose an area and a rack |
| **Mover** | Pieces in a rack or in someone's hand | Choose the destination area and rack. Deselect pieces already there |
| **Salida** | Pieces in a rack or in someone's hand | Choose **Vendida** for a sale or **Rota** for breakage |

Check the product and location against the physical piece when these details are available. Uncheck any
label that belongs to a different group. **Cancelar** keeps the original list. Confirming records the
selected pieces in **Movimientos** and leaves the rest for the next action. For example, if two pieces
were sold and one broke, confirm **Vendida** for the first two, then **Rota** for the last one.

Remove unknown, cancelled or previously exited labels. If a product is mislabeled, set it aside for
correction in **Etiquetas QR**. If another operator changes a piece during review, the entire selected
group stays pending. Review the updated list before trying again. If a confirmation loses its connection,
use **Reintentar** in the same browser tab with the same account.

## Racks: the warehouse map

**Racks** shows every area with its racks, and how many labelled pieces each rack holds. Use **Buscar rack, área o producto** to narrow the map. Without permission to see the contents, the same box is **Buscar rack o área** and finds locations only.

- **See what is in a rack:** tap it. A window lists each product with its label numbers (each one links
  to the piece), plus any manual count rows for that rack. With a mouse, hovering shows a summary.
- **Find a product:** type its code in the same search box. Only the racks that hold it stay on the map, with its pieces marked.
- **"Cómo leer los racks"** explains the drawing.

### Managing areas and racks (super_admin, admin)

- **"Agregar área"**: a new zone, such as "Bodega 1".
- **"Agregar racks"**: one or several at once, separated by commas: `A15, A16, A17`. All of them are
  added, or none if one already exists (the message says which).
- **"Editar rack"**: rename it or move it to another area. Its pieces follow the new name; their history
  keeps the old one.
- **"Eliminar rack"** / **"Eliminar área"**: only when empty.

Names are saved in capitals, up to 40 characters, and no two racks share a name, even in different areas.

## Registering an individual piece from Racks

Choose **Racks**, tap the rack on the map, then **"Agregar piezas a A14"**.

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

If somebody is carrying the piece (it is in their hand), scanning it from a selected rack puts it down in this rack
without asking.

## Carrying pieces between racks

Use **Racks** → **Levantar piezas** when you need to record who is carrying pieces before the
destination is known. For a direct transfer use **Escanear** → **Mover**.

**Pick up by scanning:** scan the pieces. Each one goes into your hand immediately.

**Pick up from a rack (a few pieces or the whole rack):** in **Levantar piezas**, tap the rack, tap the pieces you
take, or **"Todas (N)"**, then **"Levantar N piezas"**. For more than 200 pieces, use
**"Primeras 200"** and repeat in batches.

**Put down:** your hand shows "En mano: N piezas". Tick the ones you are leaving (up to 200 are
ticked by default), tap the rack on the map, and tap **"Dejar N piezas aquí"**. **"Regresarlas a su rack"** puts them
back where each one came from, even after a rename. If the original rack was deleted or cannot be
identified, the piece stays in your hand. Pick a destination on the map.

If you lose the response, tap **"Reintentar movimiento"** to check the same pieces and destination
before moving anything else. The pending move survives a reload in the same browser tab.

**Between warehouses or between people:** the pieces stay in your hand while they travel. Whoever receives
them scans them: in **Levantar piezas** they pass to that person's hand. In **Escanear** → **Mover** they go
straight into the chosen rack. Pieces that never arrived still show in the sender's hand, with the time.

If a scan says "… está en la mano de …" from a rack window, somebody else picked it up first; nothing
changes. "… todavía no está en un rack" means the label was never registered: use Entrada.

## Etiquetas QR: printing and fixing labels

**Print a batch:** tap **"Imprimir etiquetas nuevas"**, type the product, pick it, set **Cantidad** (up to 100), **"Imprimir"**. The print page
shows the labels at 60 × 30 mm; print them from the browser on the label printer.

The page lists:

- **"Libres para usar"**: printed, not yet on a piece in a rack.
- **"Asignadas"**: on a piece in a rack or in somebody's hand ("en mano").

Search by label number (`123` or `000123`) or product code. Tap a label to see its scannable QR code, identical to the printed label. You can also:

- **"Reimprimir"**: a damaged label, same number.
- **"Corregir producto"**: the label says the wrong product. Recorded in the history with both products.
- **"Cancelar"**: free labels only; it can never be used again.
- **"Ver historial"**: the piece page.

**Cancel several free labels:** in "Libres para usar" tap **"Seleccionar etiquetas"**, choose them one by one, by
product or all at once, and tap **"Cancelar seleccionadas (N)"**. They can never be used again. A label that was put
on a piece in the meantime is not cancelled: the list says which ones were not, and why.

## The piece page

Scanning a label with the phone's normal camera opens this Stock's own address followed by `/p/<number>`
(for Rhino, `stock.app.rhinoautoglass.mx/p/<number>`, as always): the
product, where the piece is now (rack, hand, or out), and its full history: printed, entered, moved, taken,
sold, corrected, with who and when.

## Inventario

Search by product or location in either list; the QR list also accepts a person’s email and shows total pieces, pieces in racks and pieces in hand. Searching does not change the totals.

- **"Piezas con QR"**: totals per product and rack from the labelled pieces, for example "5 piezas en
  racks, 2 en mano".
- **"Conteo manual"**: typed rows for glass that has no labels. Two people count each row independently
  ("Ingresa tu conteo independiente"); you see only your own count. super_admin, admin and QA see both,
  are warned when they differ ("Los dos conteos no coinciden"), and tick the row to confirm it. A
  confirmed row can only be changed by them. If the row changes while you review it, check the
  refreshed values before trying again. For edits, close the editor and reopen the updated row.

## Productos: the catalog (super_admin, admin, or whoever was given the permission)

Only in installations that keep their own products. In Rhino's, products come from Rhino Code: there is
no **Productos** in the bar, and its address says "Los productos no se administran en esta instalación."

**Productos** lists what can be chosen when a label is printed, by code, 50 per page
(**"Página siguiente"**, **"Primera página"**).

- **Find:** type part of a code, name or barcode and tap **"Buscar"**. **"Todos"**, **"Activos"** and
  **"Inactivos"** limit the list. The browser's Back button returns to the search before.
- **"Agregar producto":** only the **Código** is required. It is saved exactly as typed, with its zeros:
  `000123` and `123` are two products. Capitals do not make a different code: `abc-1` is `ABC-1`. **Check
  it before saving: it can never be changed**, because printed labels and the history use it.
- **"Editar":** the name and the barcode. If you leave empty one that had something, the app shows what
  would be lost and asks: **"Sí, borrar y guardar"** or **"No borrar"**.
- **"Desactivar":** the product can no longer be chosen for new labels, new pieces or corrections. Its
  printed labels, its pieces and its history keep working. **"Reactivar"** brings it back. Products are
  never deleted. To replace a wrong code, deactivate it and add the right one.

| What you see | What to do |
| --- | --- |
| "Ya existe el producto …" / "Ese código de barras ya es del producto …" | **"Cerrar y ver ese producto"** opens the other one. Edit or reactivate it instead of adding it again. |
| "Tiene espacios especiales o caracteres que no se ven" | Copied text can carry them. Delete the field and type it by hand. |
| "Alguien cambió este producto después de que lo abriste" | The window shows how it is now and keeps what you wrote. **"Guardar lo mío"** replaces it; **"Usar los datos de ahora"** drops yours. |
| "… No sabemos si se guardó" | Tap **"Reintentar"**. If it was already saved, it is not repeated. |
| "No se pudo comprobar tu sesión" | No connection. What you were writing is still there: tap **"Reintentar"**. |
| "En este navegador se cerró tu sesión o entró otra cuenta" / "Cambió la sesión" | Another person signed in on this device. The catalog and anything not saved are removed. |

### Many products at once: "Importar productos"

**"Importar productos"** adds and changes products from an Excel (.xlsx) or CSV file. Full instructions, in
Spanish and ready to send to whoever does it: [`importar-productos.md`](importar-productos.md).

1. Download the template on that page and fill it in: `sku`, `name`, `barcode`, `active` (`sí` or `no`). In
   Excel use the Excel template: opening a CSV removes leading zeros.
2. **"Revisar archivo"** shows what would happen, row by row, with the values before and after. An empty name or
   barcode **clears** the one the product has; it is shown in red. Products that are not in the file do not
   change.
3. Any error blocks the whole file: correct it and choose it again.
4. **"Importar…"**, then **"Sí, importar"**. All of it is saved, or nothing. The receipt has a **Folio**.

**"Cancelar"** in the review withdraws it: once you read **"Se canceló la revisión. No se importó nada."** nobody can
import it any more. In the question it only closes the question; the review stays.

If the answer does not arrive, **"Reintentar"** or **"Comprobar"** finds out what happened and never does it
twice. An import that was refused, because you lost the permission or the session, is not offered again: review the
file once more. Importing the same file again changes nothing.

Being able to manage products does not let you print, scan, count or see Movimientos: each has its own
permission.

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

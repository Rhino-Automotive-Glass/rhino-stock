# One Registrar: register, label and scan in one section

Asked by the user on 2026-12-16, acting as UI/UX designer for them. Calls I made are marked **(call)**.

## What the user decided

- Registrar and Escanear become one section, **Registrar**.
- The location can only be a rack from the list. The free-text "Ubicación" goes.
- "Etiquetado" is the product code, so it is labelled **Producto**.
- No units: every piece gets its own label. Saving a product **prints one label for that piece, already placed in the chosen rack** (chosen over "scanning only" and "product + rack without units").
- Racks are chosen with their buttons, no text field. Hovering a rack shows what is in it; clicking it opens the rack and shows each product with its label numbers.
- Inventario: "Ubicación" offers the racks of the list, or another place typed by hand.

## Design

Registrar (`/`), tabs Entrada and Salida **(call: Salida stays, as a tab, because scanning out had no other home)**.

Entrada:
1. Choose a rack: areas with their racks as buttons, each with how many labelled pieces it holds. On a screen with a mouse, hovering shows the products in it. Clicking opens the rack: its products, each with the numbers of its labels (links to the piece), and the manual count rows (blind as everywhere else); the main button is "Registrar en A14". **(call: on phones there is no hover, so the tap opens the rack and choosing happens inside it.)**
2. With a rack chosen:
   - **Pieza nueva**: Producto (catalog search) and "Registrar e imprimir etiqueta". The piece is printed and put in the rack in one request; the print page opens and its back button returns to Registrar with the same rack chosen (`/?rack=A14`) **(call: reuses the tested print page and its printer advice)**.
   - **¿Ya tiene etiqueta?**: the existing scanner and typed label number, for labels printed in Etiquetas QR.

The rack chosen can also come from `/?rack=A14`, which the Racks section links to: clicking a rack drawing there opens the same rack view, with "Registrar en A14" as a link **(call)**. A rack name in the address that is not in the list is ignored.

`/escanear` redirects to `/` (and `?modo=salida`) so old bookmarks keep working **(call)**. The bar loses Escanear; Registrar needs the scan permission, as Escanear did **(call: the typed form needed "create"; it goes away)**.

The typed form (product, location, units) is removed, and so is Inventario's "Agregar" button that led to it. Existing manual count rows stay in Inventario and can still be edited and confirmed there **(call)**.

Inventario edit: "Ubicación" is a list of the racks by area plus "Otro lugar…", which shows a text field. A row typed before the list existed ("b35") shows as rack B35, and its text is kept as it was unless the place is changed **(call: saving without touching it should not rewrite who placed it)**.

## Safety

- One request prints and places the piece. The client makes the request id once per save; sent again it returns the same label and answers "added" again (both database functions already work that way), so a retry never prints a second piece.
- The rack is checked before printing, so a rack deleted in the meantime prints nothing.
- Needs both print and scan permissions; the database checks them again.
- No database change.

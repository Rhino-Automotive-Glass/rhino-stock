# Printed labels: an operator guide

Every piece of glass carries a 60 × 30 mm label with its number and a QR code. The QR code holds the
address of the piece's page in **this installation's** Stock: `<Stock address>/p/<number>`.

## Rhino

Rhino's labels hold `https://stock.app.rhinoautoglass.mx/p/<number>`. Phase 2B keeps them exactly as
they are:

- New labels print the same text as before, character for character.
- Every label already stuck on glass keeps working: the scanner reads it as Rhino's, and opening it
  on a phone opens the piece's page.
- Nothing to reprint, nothing to relabel.

This holds as long as Rhino Stock stays at `https://stock.app.rhinoautoglass.mx` with
`NEXT_PUBLIC_CUSTOMER_ID=rhino`. If Rhino Stock ever moves to another address, old labels need either
a redirect from the old address or an owner decision to accept the old origin too (an open
decision, not built).

## Other customers

Each customer's labels hold that customer's own Stock address, for example
`https://stock.vidriosnorte.example/p/41`. Piece numbers start at 1 in every installation, so two
customers can both have a piece 41.

- The scanner accepts only labels of its own installation.
- A label of another installation, even one with a number that exists here, is refused with
  **"Esta etiqueta es de otro inventario. No se registró nada."** Nothing is looked up and nothing
  changes: the piece with the same number here is not touched.
- A Rhino label scanned in another customer's Stock is also refused, even when that customer uses a
  Rhino-compatible product catalog.
- A QR code that is not a label at all (a menu, a website) shows
  **"Este código no es una etiqueta de `<name>` Stock"**, as before.
- Typing a number in "Número de la etiqueta" works as before, leading zeros included
  (`000041` is 41): typed numbers are always this installation's.

## When a customer changes its Stock address

Labels already printed keep the old address. Before changing `NEXT_PUBLIC_STOCK_URL`:

1. Keep the old address answering with a redirect to the new one, so phones that open an old label
   still reach the piece page.
2. Know that the scanner accepts only the new origin: old labels must be reprinted, or the owner
   decides to accept the old origin as an extra scan origin (not built in Phase 2B).

## Checking a label

Scan it with any phone camera: the address shown must be this installation's Stock address followed
by `/p/` and the number on the label. Test labels in the automated suites are synthetic QR images on
a fake camera; no test prints a label or opens a production address.

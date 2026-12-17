# Moving pieces between racks and areas, and an audit page of every movement

Asked by the user on 2026-12-17 ("we want to be able to provide users the ability to move one or multiple pieces from one rack to another rack or one warehouse to another"). Designed with mockups in the conversation and approved ("look good, go ahead and implement"). Calls I made are marked **(call)**; everything else the user decided or approved.

## Why

Pieces move in the warehouse every day: sometimes a whole rack is emptied into another, sometimes a few pieces are carried by hand, and sometimes pieces travel on a truck to another warehouse, where somebody else receives them. Today the app can only move one labelled piece at a time, by scanning it in Entrada into the new rack and answering a warning. Nothing records where a piece was while it travelled, and nobody can audit who moved what, from where, to where and when.

## What the user decided

- **Everything goes through a person's hand.** Picking pieces up does not ask where they go: the person may not know yet. Two ways to pick up, one hand, then put down:
  1. **Pick up by scanning**, in a new **Mover** tab next to Entrada and Salida.
  2. **Pick up from the rack window**: select pieces, or all of them, and "Levantar". This covers moving a whole rack.
  3. **Put down** in any rack of the list, all the pieces in hand or the ones ticked; or put them back where they came from.
- **No envíos.** Travelling between warehouses is covered by the hand: the pieces stay in the hand of whoever picked them up until somebody else scans them, which moves them to that person's hand without asking. Nothing records where a truck is going, and there is no "6 sent, 4 arrived" checklist; pieces that did not arrive still show in the sender's hand, with the time.
- **No warehouse level.** Areas stay as they are; people already name areas after warehouses ("BODEGA EXTERIOR A", "BODEGA X"). A warehouse level can be added later without touching the history.
- **An audit page, Movimientos**, with everything that happens to labelled pieces: printing, entries, moves, hand-overs, exits, returns, corrections, cancellations. Who, when, from where, to where.
- Approved proposals:
  - Who moves pieces: the people who scan today (super_admin, admin, editor; `stock.scan.inventory`).
  - Who sees Movimientos: super_admin, admin and QA, the roles that confirm counts (`stock.approve.inventory`, `canConfirm`). Rhino Access is not touched. Editors still see each piece's own history.
  - Labelled pieces only. Manual counts keep no history today (4 rows in production on 2026-12-17) and stay out of v1.
  - People show as the email the app records.
  - A count "En mano: N" in the header on every page for whoever holds pieces.

## Design

### States

```
printed ──Entrada──▶ in_rack ──Levantar/scan──▶ in_hand (holder = email) ──Dejar──▶ in_rack
                        │                          │   ▲ scan by someone else: taken
                        └──Salida──▶ sold/broken ◀─┘   └─┘
```

- New piece status `in_hand`, with a new column `holder` (the email). `holder` is set exactly when the status is `in_hand`; `ubicacion` stays set exactly when it is `in_rack`.
- New history actions: `picked_up` (Levantada, from a rack), `taken` (Tomada, from another person's hand), `put_down` (Dejada, into a rack).
- New history columns: `rack_antes` (the rack a piece left when the action alone does not say it: picked_up, moved) and `mano_antes` (whose hand it left: taken, put_down, and a sale or break from a hand), and `sin_escaneo` (true when it was picked up from the rack window instead of scanned) **(call: the audit must tell a scanned move from one done on a screen)**.
- An Entrada scan of a piece in somebody's hand puts it down in the chosen rack, without a question: receiving straight into a rack **(call)**.
- A Salida of a piece in somebody's hand takes it out of the stock as from a rack **(call: a piece carried to the counter is sold from the hand)**.
- A label in a hand can still be corrected and reprinted, as in a rack.

### Picking up (Mover tab, `/racks?modo=mover`)

```
[ Entrada | Mover | Salida ]
 En mano: 3 piezas                       (orange, dashed)
  [x] RQ00003GT No. 000123   de A12
  [x] RQ00003GT No. 000124   de A12
  [x] RS00170GT No. 000130   de editor@…
  Para dejarlas, toca el rack en el mapa.   [Regresarlas a su rack]
 [Empezar a escanear]   Número de la etiqueta [____] [Agregar]
 ✓ No. 000130 tomada de editor@…
 ⚠ No. 000099 todavía no está en un rack: usa Entrada
 (map of areas and racks)
```

- Scans are saved one request each through the same queue as Entrada, so they survive a lost connection and a reload.
- Results: Levantada (from rack X), Tomada (from somebody's hand), already in your hand (nothing written), and refusals: a printed label that never reached a rack, a piece already out, a cancelled label, an unknown number. Refusals show as a warning line with the alert sound.
- The rack window, opened from the Mover map, lets the person select chips or "Todas (N)" and "Levantar N piezas". Pieces somebody else picked up meanwhile are skipped and reported.
- When the hand is not empty, the same rack window offers "Dejar N piezas aquí" with the ticked pieces.
- "Regresarlas a su rack" puts each ticked piece back in the rack it was last picked up from. A piece whose rack is gone stays in hand and is reported.
- Only the holder puts pieces down from the hand; anybody who scans can take pieces from another hand by scanning them.

### Header

- "En mano: N" (orange) next to the user menu on every page, for whoever holds pieces; it links to the Mover tab.

### Elsewhere

- Inventario (piezas con QR): pieces in a hand are listed with "En mano de <email>" as their place; the total reads "N piezas en racks, M en mano".
- Etiquetas: a label in a hand is listed under Asignadas, with "En mano".
- The piece page shows "En mano de <email>" and the new history lines.

### Movimientos (`/movimientos`)

```
Movimientos
Todo lo que pasó con las piezas con etiqueta: qué, de dónde, a dónde, quién y cuándo.
En mano ahora: [juan@… 2 piezas, desde hoy 10:42] [maria@… 1 pieza, desde hace 3 días (red)]
[Hoy|7 días|30 días|Fechas…] [Acción] [Área] [Rack] [Persona] [No. de pieza o producto] [Descargar CSV]
Hoy, miércoles 17 de diciembre
14:11  Dejada     No. 000150 RQ00003GT   mano de pedro@  →  S03 (BODEGA SUR)   pedro@…
...
[Ver más antiguos]
```

- Nav entry "Movimientos" after Inventario, for `canConfirm`. Others who open the URL get a sentence saying their account cannot see it.
- Newest first, grouped by day in Mexico City time, 100 rows per page; "Ver más antiguos" continues from the last row.
- Filters, all in the URL so a view can be shared: period (hoy, 7 días, 30 días, or two dates), action group (Entradas, Movimientos, Salidas, Etiquetas), area, rack (matches from or to), person (matches who did it or whose hand it left), and a search by piece number or product code.
- Columns: time, action (colour: entries green, pick-ups and hand-overs orange, put-downs and moves blue, exits red, label actions grey), piece (links to its page; corrections show "old → new"), from, to (racks with their area), person, and "sin escanear" when picked up on a screen.
- "En mano ahora": who holds how many pieces and since when; red after 24 hours.
- On a phone the rows become cards and the filters stack.
- "Descargar CSV" downloads the filtered rows, up to 10,000.

## Constraints

- Production data: read-only. The migration is applied by hand in the SQL editor (never `supabase db push`); the app is merged after it.
- Rhino Access, Supabase settings and email templates are not touched.
- Spanish, "tú", product name "Rhino Stock". Existing classes `.card .btn .btn-primary .btn-md .input-base`.

## Approaches considered

- **Moving:** A) choose where, then scan; B) pick up, then put down; C) from the rack window. The user rejected A (people do not know where pieces go when they lift them) and chose B + C.
- **Between warehouses:** an envío with "en camino" and "Por recibir" was mocked up; the user cut it for v1 and the hand-over replaced it. A warehouse level was cut too.

## Non-goals

- Envíos, trucks, destinations, receiving checklists.
- Warehouses as their own level.
- History of manual counts.
- Names instead of emails.

## Left to the builder

- Component and file names, the exact layout of the hand box and filters, query and index details.

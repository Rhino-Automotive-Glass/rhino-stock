# Rhino Stock demo video

A script for a 5–6 minute video that follows one windshield from the bench to the customer, then shows
the audit. Each scene says who is on screen, what to do, and what to say. The app is in Spanish; button
texts are quoted as they appear. Narration is in English; translate it if the audience is Spanish-speaking.

## Before recording

### Where to record

| | Local copy (recommended for a first take) | Production |
| --- | --- | --- |
| Address | `http://localhost:3100` | `https://stock.app.rhinoautoglass.mx` |
| Data | Test users and 3 test products; nothing reaches production | Real catalog; every action stays in the real history |
| Scanning | Laptop webcam or typed label numbers | Real phone camera and label printer |
| Needs | Docker, see "Working on it" in the README | The Cloudflare DNS record for `stock.app`, and accounts with the right roles |

History cannot be deleted, and a piece in a rack leaves the stock only through Salida (sold or broken). On
production, film real glass that is really going into the racks, or record on the local copy.

Local setup:

```bash
bash tests/db/run.sh --load
bash tests/serve.sh            # leave running; open http://localhost:3100
```

Sign in as `admin@example.test` and `editor@example.test` (password in `tests/db/seed.sql`), in two
browser profiles side by side, so the hand-over in scene 6 needs no signing out. The local products are
named "Quemacocos de prueba" and "Parabrisas de prueba"; the test racks include `A 14` and `B 35` next to
`A14` and `B35`. Delete those two in Racks before recording, or they look like a mistake.

### Props and settings

- A phone or webcam that can see a printed label; or plan to type the numbers in "¿Ya tiene etiqueta?".
- A label printer, or a normal printer on plain paper.
- Sound on: the scan beep is part of the story.
- Browser zoom so the rack map fills the frame; phone screen recording for scenes 4–7 if a phone is used.

## Scenes

### 1. The problem (0:00–0:20) — title card or the warehouse

Say: "Glass used to be counted by hand: someone typed 'RQ00003GT, rack A14, 6 units'. One typo, and the
stock was wrong. Rhino Stock gives every piece its own QR label, and a phone keeps track of it."

### 2. The warehouse map (0:20–1:00) — admin, computer

Open **Racks**. Show the areas and racks with their piece counts; hover a rack to show what is in it.
Click **"Agregar racks"** in an area and add `A15, A16` in one go.

Say: "This is the warehouse: areas, and the racks in each one. Admins keep this list, so nobody can scan
into a rack that does not exist."

### 3. A new piece gets its label (1:00–1:45) — editor, computer at the quality check

**Racks** → **Entrada** → tap `A14` → **"Agregar piezas a A14"** → **"Pieza nueva"**: type the product
code, pick it, **"Registrar e imprimir etiqueta"**. Show the print page with the label (QR, number,
product), then print it.

Say: "Once a piece passes the check, it gets a label with its own number, and it is already in rack A14."

### 4. Labels in advance, and scanning them in (1:45–2:45) — editor, phone

**Etiquetas QR**: product, **Cantidad** 3, **"Imprimir"**. Show "Libres para usar" with the three new
labels.

Back in **Racks** → **Entrada** → rack `A14` → **"¿Ya tiene etiqueta?"**: scan one label. Let the beep and
the question **"¿Agregar … al rack A14?"** be heard and seen; answer **"Sí"**. Scan the same label again:
show the alert "… ya está en A14".

Say: "Every scan asks before it counts. Scan the same piece twice, and it is not counted twice."

Optional: scan a label stuck on the wrong glass, answer **"Es otro producto"**, pick the right one,
**"Corregir y agregar a A14"**.

### 5. Moving pieces (2:45–3:30) — editor, phone

**Racks** → **Mover**. Tap `A14`, tap two pieces, **"Levantar 2 piezas"**. Point at the header:
**"En mano: 2"**. Tap rack `B35`, **"Dejar 2 piezas aquí"**.

Say: "Moving is pick up, carry, put down. While pieces travel, the app knows who has them."

### 6. Between warehouses (3:30–4:05) — editor picks up, admin receives

Editor: **Mover**, scan one piece (it goes to their hand). Admin, in the other window: **Mover**, scan the
same piece: "tomada de editor@…". Then put it down in a rack.

Say: "A truck to the other warehouse is just a hand-over. The piece stays with whoever carries it until
someone at the other end scans it."

### 7. A sale (4:05–4:30) — editor, phone

**Salida**: scan a piece, **"Vendida"**, **"Registrar salida (1)"**.

Say: "When glass leaves, one scan takes it out of stock, with the reason."

### 8. Any label tells its story (4:30–4:55) — phone camera

Open the phone's normal camera on a label; it opens the piece page. Scroll the history: printed, entered,
moved, taken, sold. (On the local copy the QR still points at production: open
`http://localhost:3100/p/<number>` in the browser instead.)

Say: "Anyone can scan a label with their camera and see where the piece has been."

### 9. The audit (4:55–5:40) — admin, computer

**Movimientos**: show today's events grouped by day, **"En mano ahora"**, then filter **Acción:
Movimientos** and a **Persona**. Click **"Descargar CSV"**.

Say: "Managers see every movement: who, when, from where, to where, and can download it for a
spreadsheet."

### 10. Close (5:40–6:00) — Inventario

**Inventario** → **"Piezas con QR"**: totals per product and rack.

Say: "One label per piece, one scan per move, and a count that people can trust."

## After recording

- On production: cancel any printed label you did not use (**Etiquetas QR** → label → **"Cancelar"**), and
  check in **Inventario** that the racks show what is really there.
- Locally: `(cd tests/stack && supabase stop)`.

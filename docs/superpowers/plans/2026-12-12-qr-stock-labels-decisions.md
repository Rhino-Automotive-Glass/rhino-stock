# QR stock labels: decisions taken while building

Decisions that the [plan](2026-12-12-qr-stock-labels.md) did not make. Each line is: what was decided — why — what it costs if it is wrong.

## Before starting

- work in place on feature branches, no separate worktree — the owner said "build it all here" and main is untouched — costs nothing if wrong, branches move anywhere
- one stacked branch per release (feat/qr-labels, feat/qr-scan-in, feat/qr-scan-out), all built before the first gate — plan gates need the owner (SQL, merge), inline execution should not wait on them — if the owner asks for changes after release 1, later branches need a rebase
- unknown codes go through the same gate under id 0 (never a real piece) — avoids 8 alerts a second — none if wrong
- client.ts also exports getJson sharing the same response handling — same session-expired rule must apply — none if wrong

## Database

- the permission check lives in a private helper private.stock_actor, not repeated in five functions — one place to get wrong, schema already closed to API roles — none
- the alert's "last" skips reprint events — otherwise a reprint would hide who scanned the piece in — none
- service_role may not execute the functions either — brief says authenticated only — a future server job would need its own grant
- cancelled labels cannot be reprinted (55000) — plan silent; a live copy of a dead number would confuse the racks — person prints a new label instead

## Label API

- databaseError takes optional per-route messages for 404/409 — the plan's status mapping alone cannot produce the 409 copy it asks for — none
- added tests/serve.sh and tests/api/run.sh (not in the file list) — shared by the API and browser tests so both refuse a non-local database — none

## Printing pages

- client.ts (postJson, getJson, the ended-session rule) built here instead of Task 4 — the print form needs the same rule — none; Task 4 only adds the gate and the queue
- requests time out after 15 s and count as "Sin conexión" — plan silent; on the owner's network requests hang instead of failing — a very slow save shows as retrying, and repeats are safe
- changing product or quantity after a failed print starts a new batch — plan says keep the batch until success, but a lost answer plus a changed order would hand back the OLD labels — the lost labels stay listed under "Impresas sin escanear" and can be cancelled
- new PageShell component for the new pages, existing two pages untouched — avoids four more copies of the header — none

## Scan gate and queue

- the gate also has hold() for frames read while an alert is open — without it, closing an alert with the label still in view raises the same alert again, forever — none
- scanning a piece whose earlier scan is still unsaved resends that one instead of adding another — otherwise a person rescanning during a Wi-Fi drop gets a false duplicate alert when it comes back — none

## Scanning in

- added view stock_piece_counts to the release 1 migration (not applied in production yet) and rebased release 2 on it — the API caps reads at 1000 rows, so grouping in the app would undercount silently — none; saves the owner a second SQL run
- /lista-inventario opens on "Conteo manual" until the first piece is scanned, then on "Piezas con QR" — spec names the tabs, not the default — one line to change
- links inside the app also ask before leaving with unsaved scans — beforeunload does not fire for in-app links — none
- .wasm added to the proxy's static-file exclusions — it needs no session, and a redirect to /login would break the reader — the file is public open-source code

### Asking before adding (owner's request, 2026-12-13)

This replaces "each scan is saved at once" in the design, for Entrada only.

- a label that was read makes a sound and opens "¿Agregar RQ00003GT No. 000123 al rack A14?"; only "Sí" sends it — the owner asked for it — two taps more per piece than before
- a piece that is already in stock, sold or cancelled gets its alert straight away, without the question — the alert already asks what to do ("Mover", "Regresar al stock")
- a piece already accepted and still being saved is not asked again — a "No" could not stop the first answer
- if the product cannot be looked up in 5 seconds, the question shows only the number — a bad connection should not stop the person
- whatever dialog is open stays until it is answered — another one taking its place would get the tap
- Salida does not ask per piece — its list is checked before "Registrar salida"
- the page asks iPhones for "playback" audio — otherwise the silent switch mutes the sounds — it may pause music that is playing; not checked on a real iPhone

### Sounds (owner's request, 2026-12-13)

- into the rack goes up (two notes when read, three when saved), out of the rack is the same backwards — the owner asked for the exit to be the entry inverted, and one note has no direction
- Salida sounds when the label is read, before the answer from the server — same as Entrada; a piece that cannot leave gets the warning right after
- a piece that is already in the Salida list makes no sound — a second sound would be counted as a second piece
- the warning is two equal low notes, it used to go down — it must not be mistaken for the exit
- square wave at 90% of full volume, about 8 times the earlier signal — the rest is the volume of the phone

## Scanning out

- Entrada and Salida are links (/escanear?modo=salida), not buttons — reloading keeps the mode, and the leave warning for links covers the switch — none
- after a save with no answer, the list is locked until the retry is answered — the server may have saved it; editing it would make the next answer ambiguous — the person cannot add pieces for those seconds
- no default between Vendida and Rota — a wrong default would silently record sales as breakage or the reverse — one extra tap per session

## After the final review

- promoted to the fix pass: "piezas guardadas" counts scans instead of pieces — the spec says the feature fails if people stop trusting a count — none
- promoted to the fix pass: camera reopened on every return to the page (reviewer's iPhone suspicion) — a frozen picture after unlocking is what Review Focus 4 forbids, and reopening is cheap — a short flicker on return
- a repeated scan_id with another reason is now refused by the database (reviewer: optional) — cheap before the SQL is run, impossible to add quietly later — none
- unsaved work is kept in the tab (sessionStorage, one entry per person) and the Back button does not ask — iPhones may show no question, so storing protects more than asking — closing the tab still loses unsaved scans, after the browser's warning where it has one
- a restored scan forgets an earlier "Mover" or "Regresar" — that answer was about where the piece was then — the person may be asked a second time
- a scanned label that leaves the white frame but stays in the camera picture still counts as in view — avoids false duplicate alerts from a moving hand — to scan it again on purpose, point the camera away first
- an unsaved Salida list comes back later in the same tab, with a notice to check it, even after answering that it is fine to leave — losing a list is worse than seeing it again — an old list must be emptied by hand
- the reviewer's "declined to judge" list stands as it is (1.5 s rule, service_role, no-role users see no pieces, emails in the history, "A14" and "A 14" are different racks, 1000 rack suggestions, Salida retries by button) — each follows the spec or an earlier decision — "A 14" typed by mistake makes a second rack; move the pieces to fix it

## Known small problems, not fixed

- Salida shows one alert at a time, so two sold labels in one frame raise only one alert (neither is listed)
- If the QR reader file fails to load, the message talks about camera permission
- Opening /p/<number> signed out goes to /login and does not return to the piece
- A person with no role but a direct print permission can create labels and cannot see them; give them a role
- After an iPhone is unlocked, sounds may stay off until the next tap (unproven, check on a real iPhone)

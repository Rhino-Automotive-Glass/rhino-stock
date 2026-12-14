# Racks and areas for Rhino Stock

Items marked **(call)** are the builder's choice. The others were decided by the owner on 2026-12-14.

## Why

A rack was only a word that somebody typed while scanning. "A 14" and "A14" became two racks, and nobody could see or correct the list. The owner wants a section to update the rack areas and add more racks.

## Decided by the owner

- An area is a zone of the warehouse that holds several racks: area A holds A12 and A14.
- super_admin and admin manage areas and racks. Editors keep scanning into them.
- A piece can only be scanned into a rack from the list.

## Approaches considered

- **A. Two tables, and each piece linked to its rack by name (chosen).** The database itself refuses a rack that is not in the list, carries the pieces along when a rack changes its name, and refuses to delete a rack that has pieces.
- **B. Two tables, checked only by the app.** Less SQL, but an old tab or a second phone could still use a name that is gone.
- **C. No tables: areas taken from the first letters of the name.** Nothing to manage, but an empty rack cannot exist and an area cannot have a name.

## How it works

`/racks`, the fifth section of the bar, for people with the new permission `stock.manage.racks`:

- Add an area, change its name, delete it when it has no racks.
- Add racks to an area, several at once separated by commas: `A15, A16, A17`. All of them or none, and the message names the ones that exist **(call)**.
- Change the name of a rack, or move it to another area.
- Delete a rack when nothing is in it **(call)**.

Names are stored trimmed and in capitals, at most 40 characters, like racks before. No two racks share a name, not even in different areas: the name is what a person reads on the rack.

Changing the name of a rack changes it for the pieces in it and for the rows of the manual count. The history of a piece keeps the name the rack had then **(call)**.

`/escanear` offers the racks grouped by area. Typing still filters them; a name that is not in the list cannot be used. If a rack is deleted or renamed while somebody scans into it, the scan is not saved and an alert says so.

The manual form ("Ubicación") is still free text **(call)**: the owner's decision was about scanning.

## Data

- `stock_areas`: `id`, `name`, `updated_by`, `updated_at`.
- `stock_racks`: `id`, `name`, `area_id`, `updated_by`, `updated_at`.
- `stock_pieces.ubicacion` references `stock_racks.name`, `ON UPDATE CASCADE`.

The migration fills them with the racks in use, in areas named after their first letters (A12 → area A).

Anyone with a role can read them, and so can a person with only the scan permission. Writing needs `stock.manage.racks`.

## Rollout

1. SQL by hand. From then on the live app cannot scan into a rack that is not in the list.
2. Merge right after. The new version needs the tables: without them nobody could choose a rack.

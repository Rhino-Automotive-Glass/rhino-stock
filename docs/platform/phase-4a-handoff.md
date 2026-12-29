# Phase 4A handoff: seeing the inventory is a permission, and what to check before activation

For the owner, the Platform (4C) and the next agent. Written on 2026-12-28 on the working tree of `main` `f6c8d93`. **Rhino
production has the migration since that day**, applied before the merge at the owner's request. No standalone customer has any of
it yet. Evidence: [`PHASE-4A-VERIFICATION.md`](../../PHASE-4A-VERIFICATION.md).

## 1. What changes

| | Before | Now |
|---|---|---|
| A person with a role and an individual denial of `stock.view.inventory` | Read every piece, history, count and rack list of that customer | Reads none of it, in the database, the API, the pages, the exports and the pages already open |
| The same person's scan and print permissions | Worked, and the answers told them the piece, its place and who had it | Work the same, by number, and answer only what happened |
| Permissions that could not be read | Shown as "your account cannot", or as an empty list | Said as a failure (503); nothing is shown |
| An operator before activation | Read `status` and compared by eye, only locally | `checks/activation.sql` compares identity, address, product source, migrations, ledgers and clean-up, on any installation |

People with a role and without a denial notice nothing. Surfaces, permissions and limits:
[Seeing the inventory](security-model.md#seeing-the-inventory).

## 2. Order of release

> **`20261228000002` had to be live in Rhino production before the app of this phase merged; it is.** Merging to `main` deploys at
> once, and the app calls `public.stock_own_hand()` and `public.stock_labels_to_print()`, which that migration creates.

Steps 1 to 3 were done on 2026-12-28.

1. Confirm which migrations Rhino production has (§6).
2. `supabase/module/checks/inventory-viewers.sql` on production, read-only: who stops seeing the inventory. Decide each one in Access.
3. The owner applies `20261228000002`, by hand ([steps](production-compatibility.md#seeing-the-inventory-20261228000002-applied-on-2026-12-28)).
4. Merge the app.
5. The Platform repins Stock and changes its own expectations (§4). Until then it keeps installing Phase 3, which is whole.
6. Customers: database first (`install`, or the provisioner), then the app, then [the check](../deployment/activation-readiness.md).

The app of Phase 3 on a database with the migration works for everybody without a denial (tested). The app of this phase on a database
without it also works for them; what fails is the person with a denial, whose hand and labels cannot be loaded.

**Going back.** First the previous app. Then, only in the Rhino database and only if needed, `docs/platform/undo/20261228000002.sql`.
In a module installation the database stays, or gets a newer migration.

## 3. Contract

### Database

| Object | |
|---|---|
| `public.stock_own_hand() → TABLE(id bigint)` | New. `scan.inventory`; empty without a role |
| `public.stock_labels_to_print(p_batch_id uuid, p_piece_id bigint) → TABLE(id, etiquetado, created_at, batch_id)` | New. `print.labels`; empty without a role; only labels that the caller printed or reprinted, not cancelled. One of the two arguments |
| Nine action functions | Same names, arguments, permissions, effects, errors and replay. For who may not see the inventory, everything in the answer except `result`, and `id`, `result`, `problem` of each piece, is null; a printed label also keeps its product |
| Read policies of `stock_pieces`, `stock_piece_events`, `product_stock`, `stock_areas`, `stock_racks` | One for each table, with new names |
| `private.stock_can_view()`, `stock_scan_answer(jsonb)`, `stock_label_answer(…)` | New, not callable by any API role |

No table, column, permission, default grant or view changes: 9 and 28 standalone, 8 and 26 rhino, as before. The catalog gains the same facts with
both product sources: 250 (rhino) and 321 (standalone); 244 in the Rhino database.

### App

`GET /api/access` is new. `GET /api/inventory`, `/api/pieces/<n>` and `/api/racks/<id>` answer 403 without the permission and 503 when it could not be
checked. **A person without a role now gets 403, not 404, from `/api/pieces/<n>`**: the refusal does not depend on the number.
`POST /api/inventory` answers `{"success": true}`, without the row, to who may add a count and not see it.

### Hashes

`20261228000002_stock_inventory_view_permission.sql`: `96037e8adbba14c62d2f2d10e045ce68f012f5e62b8daa01072d4eea9cee8e00`. The other changed
module files, what did not change and every path: [verification, §6](../../PHASE-4A-VERIFICATION.md#6-files). They are those of the working tree:
take them again from the merged commit before pinning.

## 4. For the Platform (4C)

**`tests/business.ts`, `denial()`, lines 361–376 at `cc22ae4`, will fail with this Stock, and must be changed on purpose.** It denies `print` and
`view` to the worker, reads `/rest/v1/stock_pieces?select=id` and requires two rows ("Hierarchy read behavior changed. Review Stock
view policy."). The right expectation is now none, and its last message ("hierarchy reads despite view denial") should say the
opposite. The same function takes `view` from the approver role: people with only that role stop reading too.

`src/registry.ts` pins exact lists. With this release it needs, reviewed there and not copied from here:

| | |
|---|---|
| Migrations | `supabase/migrations/20261228000002_stock_inventory_view_permission.sql`, for both product sources |
| Functions for signed-in people | `public.stock_own_hand()`, `public.stock_labels_to_print(uuid, bigint)`, in both sources (`baseApi`, not product administration) |
| Suites | `tests/db/inventory_view.sql` and the new `tests/standalone/db/view-denial.sql`, for both sources |
| Checks of the manifest | `checks.activation`, `checks.inventoryViewers`: new keys; the operator's, read-only |
| Read-only suite for targets | `tests/api/target.readonly.test.ts` expects 403 for the person without a role |

Useful there: running `checks/activation.sql` with the values of the customer's record as the last gate before the launcher, and scheduling the clean-up.

## 5. Decisions for the owner

What was built is the narrow reading of each one. None blocks the release.

| | What it does now | The alternative |
|---|---|---|
| Manual counts without seeing them | Adding one works. Changing, confirming and deleting need `view`: they are done on a row that the person saw | Functions of their own that act on a row by its id, blind |
| Without a role, with an individual `view` | Still nothing, as before | Let an individual grant be enough |
| Without a role, with an individual `scan` or `print` | Acts by number, as before; is not told what is in their own hand nor given labels to print again | The same as above |
| A scan by somebody who cannot see | One result for each number (`already out`, `in another rack`), without which they could not work | One "not added" for everything |
| Reprinting by somebody who cannot see | Gives the label with its product, for any number, and leaves a record | Only labels that they printed first |
| Deleting a rack without seeing it | Not offered on the screen; the API still refuses only racks that hold something | Offer it: a refusal says that it is not empty |

## 6. What Rhino production has

All three: `20261227000001`, `20261228000001` and `20261228000002`. The records disagreed about the first two: Stock's (headers,
[production compatibility](production-compatibility.md), [Phase 3 fixes](phase-3-fixes-handoff.md), PR 46) said applied on 2026-12-28, and
the Platform's `docs/phase-3-handoff.md`, line 67, that the owner had answered no. A read-only look on 2026-12-28, before applying the
third, settled it: 237 catalog facts, identical to the replay with both. **The Platform's note is out of date and should be corrected there.**

Nobody in Rhino had a denial or a role without the permission (`checks/inventory-viewers.sql`, no rows), so nobody stopped seeing the
inventory. To look again:

```sql
SELECT to_regprocedure('public.stock_product_admin_capabilities()') IS NOT NULL AS phase_3a,
       to_regprocedure('public.discard_stock_product_preview(uuid)') IS NOT NULL AS phase_3_fixes,
       to_regprocedure('public.stock_own_hand()') IS NOT NULL AS phase_4a;
```

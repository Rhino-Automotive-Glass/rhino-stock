# Phase 3A handoff: product administration in the database

For the agents that build the screens (3B) and the importer (3C), and for the Platform. What was run
and what is still open: `PHASE-3A-VERIFICATION.md`. The code is one migration,
`supabase/migrations/20261227000001_stock_product_admin.sql`; this text was written
before it was committed or applied anywhere.

**Extended on 2026-12-28** by a second migration, `20261228000001_stock_product_preview_discard.sql`: a person can
discard their own preview, and the owner can clean up expired ones. The migration of 3A was not edited. What
changed since this text (one more public function, the catalogs' facts and the hashes of §10) is in
[Phase 3 fixes](phase-3-fixes-handoff.md); §10 below stays as the record of 3A alone. Rhino production has both migrations since 2026-12-28, and the code was merged that day in one pull request with 3A, 3B,
3C and the fixes: [Phase 3 fixes](phase-3-fixes-handoff.md). The date in the migration's header
changed its hash; the current one is there.

## 1. The model in short

- Only an installation whose record (`private.stock_module_state`) says `standalone` administers
  products. Everywhere else the same seven functions exist and refuse everybody, administrators
  included. Rhino's products stay Rhino Code's.
- The permission is `stock.manage.products`. A role, an individual grant or an individual denial decides
  it, as for every other permission; a denial wins, for a super admin too. It gives no inventory
  rights, and no inventory permission gives it.
- Codes (SKU) never change, nothing is deleted, `metadata` is never touched or shown. Pieces, printed
  labels, counts and history do not change when a product does.
- An inactive product leaves the normal search and new prints and corrections; its pieces, labels and
  reprints keep working.
- `search_stock_products` (the search of the inventory forms) is unchanged.

## 2. The functions

Call them with the person's own session (`supabase.rpc(name, args)`). `anon` and `service_role` cannot.
Pass **every** argument by name: none has a default, on purpose, so nothing is cleared by omission.

| Function | Returns (`jsonb`) |
|---|---|
| `stock_product_admin_capabilities()` | `{contract, supported, can_manage, reason, limits}` |
| `list_stock_products(p_query text, p_status text, p_after text, p_limit integer)` | `{items: Product[], total, next_after}` |
| `create_stock_product(p_request_id uuid, p_sku text, p_name text, p_barcode text, p_active boolean)` | `{result: 'created', product}` |
| `update_stock_product(p_request_id uuid, p_product_id uuid, p_version text, p_name text, p_barcode text, p_active boolean)` | `{result: 'updated' \| 'unchanged', product}` |
| `set_stock_product_active(p_request_id uuid, p_product_id uuid, p_version text, p_active boolean)` | `{result: 'updated' \| 'unchanged', product}` |
| `preview_stock_product_batch(p_rows jsonb)` | `Preview` |
| `confirm_stock_product_batch(p_request_id uuid, p_preview_id uuid, p_digest text)` | `{result: 'applied' \| 'unchanged', totals, confirmed_at}` |

```ts
type Capabilities = {
  contract: 1
  supported: boolean
  can_manage: boolean
  reason: null | 'unsupported' | 'inconsistent' | 'permission'
  limits: {
    max_rows: 1000; max_bytes: 2000000; preview_minutes: 30; previews: 5
    page_size: 100; query_length: 100; sku_length: 64; name_length: 300; barcode_length: 64
  }
}
type Product = {
  id: string; sku: string; name: string; barcode: string | null; active: boolean
  created_at: string; updated_at: string
  version: string            // opaque: send it back, never build or read it
}
type Values = { name: string; barcode: string | null; active: boolean }
type PreviewRow = {
  row: number                // position in p_rows, from 1
  action: 'create' | 'update' | 'unchanged' | 'invalid'
  product_id: string | null  // the product with this code, if there is one
  version: string | null
  sku: string | null         // as stored, or as it would be
  before: Values | null      // null for a new code
  after: Values | null       // null when invalid
  changes: ('name' | 'barcode' | 'active')[]
  errors: FieldError[]
}
type Preview = {
  valid: boolean
  preview_id: string | null; digest: string | null; expires_at: string | null // null unless valid
  totals: {
    rows: number; create: number; update: number; unchanged: number; invalid: number
    activate: number; deactivate: number; clear_name: number; clear_barcode: number
  }
  rows: PreviewRow[]
}
type FieldError = {
  field: 'sku' | 'name' | 'barcode' | 'active' | 'row' | 'rows' | string // a string: the unexpected key
  code: string
  first_row?: number                 // duplicate_in_batch
  product_id?: string; sku?: string  // taken: who has it
}
```

`capabilities` answers any signed-in person and names no product; use it to decide what to show. It is
not the protection: every function checks again. `reason: 'inconsistent'` means the installation record
and the objects disagree; show "not available" and tell the owner.

`list`: `p_status` is `'active'`, `'inactive'` or `'all'`; anything else is refused. `p_query` (null or
blank = everything) is found anywhere in the code, name or barcode, ignoring case; `%` and `_` are
ordinary characters. Order is the code, ignoring case. `p_limit` null = 50, held to 1..100. For the
next page send `next_after` as `p_after`; null means the last page. `total` counts the whole search,
not the page.

## 3. Rules for values

| Field | Rule |
|---|---|
| `sku` | Spaces around it are removed. 1 to 64 characters. Text: `000123`, `0123` and `123` are three products. Matches an existing product ignoring case; the stored spelling stays |
| `name` | Spaces around it are removed. Up to 300 characters. Blank or null means empty text |
| `barcode` | Text, spaces around it removed, up to 64 characters, unique exactly as written. Blank or null means none, and **clears** the one there is |
| `active` | A boolean, always given |
| new codes and changed barcodes | No control or invisible characters (tab, line break, no-break space, zero-width…): `invalid_characters`. Two codes that look alike would be two products forever. Existing ones are not affected |

A batch row has exactly the keys `sku`, `name`, `barcode`, `active`: a missing key is an error
(`required`), an extra one too (`unexpected`), a number is not text (`not_text`), `"true"` is not a
boolean (`not_boolean`). Products absent from the batch are not touched. Products of one batch may
exchange barcodes.

## 4. Errors

Read `error.code` (SQLSTATE) and `JSON.parse(error.details).code`. **Not the HTTP status**: PostgREST
answers 500 for `55000` and `P0002`. Messages are English and for logs only; screens write their own.

| SQLSTATE | `details.code` | HTTP from PostgREST | Meaning, and what to do |
|---|---|---|---|
| `42501` | (`details` is null) | 403, 401 signed out | Not permitted, or not any more. Reload the capabilities |
| `55000` | `unsupported` | 500 | Products are not administered in this installation |
| `55000` | `inconsistent` | 500 | The installation needs its owner |
| `55000` | `stale_version` + `current: Product` | 500 | Somebody changed it. Show `current`; saving again needs its `version` and a new request id |
| `55000` | `request_reused` | 500 | This request id already did something else: a bug in the caller |
| `55000` | `preview_unavailable` | 500 | Expired, already used, replaced by newer ones, or not this person's. Preview again |
| `55000` | `preview_mismatch` | 500 | The digest is not this preview's |
| `55000` | `preview_stale` | 500 | A product of the batch changed, or a code or barcode was taken, since the preview. Preview again and show it again |
| `22023` | `invalid` + `errors` | 400 | Field errors; for a whole batch `field` is `rows`: `not_an_array`, `empty`, `too_many_rows`, `too_large` |
| `22023` | `invalid_request` | 400 | Missing request id, product, version, preview or digest; unknown status; search too long |
| `23505` | `taken` + `errors` | 409 | The code or barcode belongs to another product, named in `errors` |
| `P0002` | `not_found` | 500 | No such product |

Field codes: `required`, `not_text`, `not_boolean`, `too_long`, `invalid_characters`,
`duplicate_in_batch` (with `first_row`; every repeated row has it, the first included), `taken`,
`unexpected`, `not_an_object`.

A preview with bad rows is **not** an error: it answers 200 with `valid: false`, every problem of every
row, and nothing to confirm.

`databaseError` (`src/app/lib/inventory/responses.ts`) already maps `42501`, `P0002`, `22023` and
`55000`, but drops `details`; 3B needs an answer that keeps `code`, `errors` and `current`.

## 5. Retries and concurrency

1. Make one `p_request_id` (`crypto.randomUUID()`) per action of the person, when they press the button.
2. No answer (network, timeout, `57014`, a 5xx without `details`)? Send **the same id with the same
   arguments**. If the first one arrived, the answer is the first answer, with no second write and no
   second record; if not, it happens now.
3. A refusal stores nothing. After the person changes anything, use a new id.
4. An id is good for one person, one operation and one payload, for ever; otherwise `request_reused`.
   A repeated request still needs the permission.
5. For a confirmation, retry with the same id **before** making a new preview: a successful confirmation
   removes its preview, so another id would get `preview_unavailable`.
6. After a refusal for permission or session of a confirmation whose earlier delivery got no answer, do not send it
   again: `discard_stock_product_preview` says whether it was done, and if not, makes sure that it never is.

Edits carry the `version` that the person saw. It changes with anything in the row, metadata included.
Saving the values that are already there answers `unchanged` and writes nothing: `updated_at` stays.

Confirmation applies the whole batch or nothing. It is bound to the rows as checked, the person, the
installation and the state of the products in it. Under the lock the plan is made again and must be
identical. A change to a product that is not in the batch does not matter.

Writers wait for each other (`SHARE ROW EXCLUSIVE` on `public.stock_products`); searching, printing and
scanning do not wait. The API gives a signed-in person 8 seconds per statement. The permission is
checked again after the wait.

One known race: if the owner runs `private.stock_put_product` while a person's change that creates the
same code is open, the owner's call fails with a plain `23505`, changes nothing, and works when run
again.

## 6. Limits

From `limits`, so nothing is copied: 1000 rows per batch; 2,000,000 bytes of `p_rows` as PostgreSQL
writes it (UTF-8); 30 minutes per preview; the last 5 previews of each person. The largest batch (1000
rows, every field at its maximum) goes through PostgREST, and its answer fits Vercel's 4.5 MB limit for
a function response. A file with more rows is split by the person, not silently: each part is
confirmed on its own, so "all or nothing" holds per part.

## 7. Examples (synthetic, real answers)

Create, then repeat with the same id (same answer):

```json
{"p_request_id": "11111111-1111-4111-8111-111111111111", "p_sku": " 000777 ",
 "p_name": "Parabrisas de prueba", "p_barcode": "0750000000017", "p_active": true}
```
```json
{"result": "created", "product": {"id": "dd7c1256-3745-449a-bc83-1243f61443c9", "sku": "000777",
 "name": "Parabrisas de prueba", "active": true, "barcode": "0750000000017",
 "version": "743dbcabbc6cd5cbf7c7ec897dbb73223b264e59163027fd2a5e9876cf308385",
 "created_at": "2026-12-28T01:02:19.727545+00:00", "updated_at": "2026-12-28T01:02:19.727545+00:00"}}
```

Refused:

```
create, sku "000777" again      23505  {"code": "taken", "errors": [{"sku": "000777", "code": "taken", "field": "sku", "product_id": "dd7c1256-…"}]}
create, sku "", active null     22023  {"code": "invalid", "errors": [{"code": "required", "field": "sku"}, {"code": "required", "field": "active"}]}
update with an old version      55000  {"code": "stale_version", "current": {"id": "dd7c1256-…", "sku": "000777", …}}
preview of {}                   22023  {"code": "invalid", "errors": [{"code": "not_an_array", "field": "rows"}]}
```

A valid batch, clearing a name and a barcode and adding an inactive product:

```json
[{"sku": "000777", "name": "", "barcode": null, "active": true},
 {"sku": "AB-9", "name": "Medallón de prueba", "barcode": "0042", "active": false}]
```
```json
{"valid": true, "preview_id": "95d5d24c-85b0-475e-bb50-1a57c3b4510e",
 "digest": "2ff0c31021734ecee31671f32cf451e75d9464ac94d6409b6a4d3b3c90486ddd",
 "expires_at": "2026-12-28T01:32:19.751315+00:00",
 "totals": {"rows": 2, "create": 1, "update": 1, "unchanged": 0, "invalid": 0,
            "activate": 0, "deactivate": 0, "clear_name": 1, "clear_barcode": 1},
 "rows": [
  {"row": 1, "action": "update", "sku": "000777", "product_id": "dd7c1256-…", "version": "743dbcab…",
   "before": {"name": "Parabrisas de prueba", "barcode": "0750000000017", "active": true},
   "after": {"name": "", "barcode": null, "active": true}, "changes": ["name", "barcode"], "errors": []},
  {"row": 2, "action": "create", "sku": "AB-9", "product_id": null, "version": null, "before": null,
   "after": {"name": "Medallón de prueba", "barcode": "0042", "active": false},
   "changes": ["name", "barcode", "active"], "errors": []}]}
```

Confirmed with that `preview_id` and `digest`:

```json
{"result": "applied", "confirmed_at": "2026-12-28T01:02:19.762843+00:00",
 "totals": {"rows": 2, "create": 1, "update": 1, "unchanged": 0, "invalid": 0,
            "activate": 0, "deactivate": 0, "clear_name": 1, "clear_barcode": 1}}
```

An invalid batch:

```json
[{"sku": "AB-9", "name": "A", "barcode": "0042", "active": "true"},
 {"sku": 123, "name": "B", "barcode": null, "active": true},
 {"sku": "ab-9", "name": "C", "barcode": null, "active": true}]
```

answers `valid: false`, `preview_id: null`, `totals.invalid: 3`, and these errors:

```
row 1  [{"field": "sku", "code": "duplicate_in_batch", "first_row": 1}, {"field": "active", "code": "not_boolean"}]
row 2  [{"field": "sku", "code": "not_text"}]
row 3  [{"field": "sku", "code": "duplicate_in_batch", "first_row": 1}]
```

## 8. For 3B (screens and routes)

- Add a flag for `stock.manage.products` in `src/app/lib/auth/permissions.ts`, and show the section only
  when `capabilities` says `can_manage`. On Rhino it never does.
- Follow the existing route pattern: user → flag → `actor_id` → `sessionChanged()` → validate → `rpc`.
  Never a service-role key, never a table.
- Show `clear_name`, `clear_barcode`, `activate` and `deactivate` before the confirmation, not only the
  number of rows.
- Keep `p_name`, `p_barcode` and `p_active` filled from the product in the edit form: `update` replaces
  all three.
- **Do not merge app code that calls these functions until the migration is live in Rhino production**
  (§11): the merge deploys Rhino too.

## 9. For 3C (CSV and XLSX)

- Send the rows as text exactly as read. An XLSX cell stored as a number has already lost its leading
  zeros and maybe digits: refuse it with its cell address, or ask the person; do not turn it into text
  quietly.
- Headers `sku,name,barcode,active`. Turn `active` into a boolean with a short, documented list of
  words; an empty cell is an error, not `false`.
- `row` is the position in the array sent. Keep a table from there to the line of the file (header, blank
  lines).
- Leave duplicates, codes and barcodes in use, and lengths to the preview; it reports all of them at once.
- Do not store the file. The database keeps the changed values, not the file or its name.

## 10. For the Platform

Stock's tree is `7279eea` plus uncommitted changes, so there is no revision to pin yet. Compared with the
Platform's `development.lock.json` at `627754a` (Stock `b54a26c`, 27 inputs), 21 are unchanged:
the installer, baseline, both adapters, `register.sql`, `access-contract.sql` and `catalog.sql` among
them.

| Input | SHA-256 before → now |
|---|---|
| `supabase/migrations/20261227000001_stock_product_admin.sql` | **new** → `62fd645f0737dbba0c8cc052b9d35f5921a88eb5d477364fd479454cbe37ea25` |
| `supabase/module/module.json` | `e9aedd281484627c66a1aae3b49052cab3e5193bcce0a1757bf59a90f290bf82` → `b025abe1564d76bd9939033a0d48be4858afc78a54f32691c3b07fc94d245790` |
| `supabase/module/checks/verify.sql` | `4b920b65112ccd7b5b2c8ccbe7cf690b2e5a6055b89e0ecbe4233969fbec6b5b` → `21c4f6df110a85ab9ad8278495ff3248d11a75b4d6aff877a705897c9b411742` |
| `supabase/module/checks/security.sql` | `728c2cc31a91174b330c75fae36cf73b9393da8abbceff22da372c95af6d7334` → `e80eed25bfdcd48290bafa8b2c5ed56c02d45275b4a88885147deb638110b7fc` |
| `supabase/module/expected/catalog-rhino.txt` | `897bd3f055ca30db6b42afaba6caded58a4ba7e2ad0f48e7bd9c52ab6a9d2516` → `34b1b4b0a42011b358c1e273d0bc65eaa10430f23407f7b88b4061d2683530e1` |
| `supabase/module/expected/catalog-standalone.txt` | `fab6dd5ffd9d2a098586486b88949343721a75a53febf5643d1ebb109553f733` → `4853de2499185ebbf1f9e80892eaf28f3b5c308ec3705dd4663e5bb5aa1afaeb` |
| `tests/standalone/db/registration.sql` | `59f14eab9bd7f58fae99adf260ce5e317a530460f6f8603df49499d480f03808` → `9773ed82ee78f8f0a0f47a2b9038b49c63fbd67f4a1edc02cc25455d06ae7629` |

New suites the Platform may add to what it runs: `tests/standalone/db/product_admin.sql` and
`product_paths.sql` (standalone), `tests/db/product_admin_refused.sql` (rhino),
`tests/standalone/product-concurrency.sh`.

**Order.** Unchanged: Access, then `baseline/stock.sql`, the product source, `register.sql`, then
`20261227000001` in its own transaction with its row in both ledgers. A standalone installation has 4
Stock rows in each ledger instead of 3, and so has a rhino one. Until the migration is applied, only the
`history` scope of the new `verify.sql` can pass; `all` fails, as intended.

**Manifest.** `provides.api` has the seven functions. `provides.permissions` is still the eight of
`register.sql`, which the Platform's parser requires together with its 26 grants. What depends on the
source is in the new `provides.bySource`:

| | `standalone` | `rhino` |
|---|---|---|
| Permissions in a fresh installation | 9 | 8 |
| Default grants in a fresh installation | 28 | 26 |
| Registered by | `register.sql`, and `stock.manage.products` by the migration | `register.sql` |
| Expected catalog | `expected/catalog-standalone.txt`, 309 facts (+64) | `expected/catalog-rhino.txt`, 241 facts (+17) |

An upgraded installation may have other totals: grants are made once, when the permission is created,
and never restored.

**What must change in the Platform** (tried in a throwaway clone; nothing was changed in its repository):

1. Review and refresh the lock: 28 Stock inputs. Until then it refuses this Stock, which is right.
2. Tests that assume Stock has no later migration:
   `tests/deploy.test.ts:406` (27 → 28 inputs); `tests/platform.test.ts:96`, `:122`, `:132` and
   `tests/upgrade.test.ts:80`, `:112` (one more step); `tests/live.ts:210-214` (4 → 5 rows after its
   synthetic step); `tests/ledgers.test.ts:222`, which expects a plan to be refused when a row is missing from
   both ledgers: true for the baseline, product source and registration, but a migration missing from
   both is simply pending.
3. Nothing in `src/`. With the lock refreshed and the two counts of `live.ts` changed, its live
   integration passed for both sources, and an installation made by its engine from Phase 2's Stock took
   the migration, keeping a removed grant removed.
4. Its report shows "Role defaults changed. Review intentional grants or removals separately." after
   a standalone installation is upgraded: those are the two new grants. It is a notice, not drift.

## 11. Rollout and rollback

Nothing here is approved for release. When the owner decides:

1. Rhino production: read-only check that its catalog is the 218 facts of
   `tests/standalone/fixtures/catalog-rhino-before-20261227000001.txt`; the owner applies the migration
   by hand (never `supabase db push`); check that `stock_product_admin_capabilities()` exists; write the
   date in the header **before** any customer has the file. That changes the file's SHA-256 in §10, and
   from the first installation on it is frozen.
2. Merge Stock. The app does not change in 3A, so the order of 1 and 2 only matters from 3B on; keep it.
3. The Platform reviews and pins the merged revision, then upgrades customers.
4. 3B and 3C merge after 1.

Rollback on Rhino: the ten `DROP FUNCTION` lines in the header, with an app that does not call them
(`npm run test:pathb-undo`). On a module installation there is no undo by hand, because both ledgers
record the file: to stop product administration, remove or deny `stock.manage.products` in Access (it
takes effect at the next call); to change the code, a newer migration. A migration that fails while
being applied leaves nothing behind and `install` resumes it.

## 12. For the next agent

- Decisions the owner has not confirmed: `PHASE-3A-VERIFICATION.md` §8.
- Run `npm run test:standalone:db -- customer-b` first; it holds every rule above.
- A new way to change products goes through `private.stock_product_plan` and `private.stock_product_apply`
  under the same lock. Do not use `private.stock_put_product`: its defaults clear barcode and metadata.
- `private.stock_product_changes` has no reader yet. If 3B wants to show who changed what, that is a new
  function in a new migration.

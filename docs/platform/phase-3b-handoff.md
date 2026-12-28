# Phase 3B handoff: the Productos screen and its routes

For the agent that builds the importer (3C), and for the Platform. What was run and what is open:
`PHASE-3B-VERIFICATION.md`. The database contract is 3A's
([hand-off](phase-3a-handoff.md)); 3B did not change it, nor any SQL. This text was written before
it was committed. Rhino production has both migrations since 2026-12-28, and the code was merged that day in one pull request with 3A, 3B,
3C and the fixes: [Phase 3 fixes](phase-3-fixes-handoff.md).

## 1. What there is

| Path | What |
|---|---|
| `src/app/lib/auth/permissions.ts` | `canManageProducts`: `manage.products` granted **and** the database answers `can_manage` |
| `src/app/lib/products/access.ts` | `getProductAccess(supabase)` → `{status: 'ready', limits}` or `permission`, `unsupported`, `inconsistent`, `unavailable`. `readProductAccess` is the pure part |
| `src/app/lib/products/server.ts` | `answerProductChange(request, change, success?)`, `answerAccess()`, `isText`, `readTyped` |
| `src/app/lib/products/errors.ts` | `refusal(code, more?)`, `explainProductError(error)`: one table of codes, statuses and Spanish messages |
| `src/app/lib/products/client.ts` | `readProblem(saved)`: what a refusal means for a screen |
| `src/app/lib/products/values.ts` | `trimSpaces`, `isStorable`, `clearedFields`, `isChanged`, `keepTyped`, `describeFieldError(error, limits)` |
| `src/app/lib/products/filters.ts`, `list.ts` | The address of the catalog (`productsHref`, `parseProductFilters`); `loadProducts` |
| `src/types/products.ts` | `Product`, `FieldError`, `ProductLimits`, `ProductSaved`, `ProductErrorCode`, `ProductErrorBody` |
| `src/app/api/products/**` | The routes (§2) |
| `src/app/productos/page.tsx` | The page: guard, then `ProductCatalog` |
| `src/components/products/*` | `ProductCatalog`, `ProductSearch`, `ProductForm`, `ProductActive`, `ProductDialog`, `ProductText`, `useProductSave`, `useSessionGuard` |
| `src/components/MainNav.tsx` | "Productos", fifth in the bar; below 360 px a long label may take two lines |
| `docs/platform/phase-3b/*.png` | Screenshots, phone and desktop, synthetic data |

## 2. Routes

All answer JSON with `Cache-Control: private, no-store`, use the person's own session, and write only
through 3A's functions.

| Route | Body | Answer |
|---|---|---|
| `GET /api/products/access` | | `{actor_id}` if this session may administer products |
| `POST /api/products` | `actor_id, request_id, sku, name, barcode, active` | 201 `{result: 'created', product}` |
| `PATCH /api/products/[id]` | `actor_id, request_id, version, name, barcode, active` | 200 `{result: 'updated' \| 'unchanged', product}` |
| `POST /api/products/[id]/active` | `actor_id, request_id, version, active` | the same |

`name` and `barcode` are text or null and must be present: one left out is `invalid_request`, never a
cleared field. A number is refused, it has already lost its zeros. A `sku` in a PATCH is refused.

There is no route to read the catalog: the page reads it on the server. `GET /api/inventory/search` is
unchanged, with its own permissions.

### Refusals

`{error, code, errors?, current?}`. `error` is Spanish, ready to show; decide with `code`.

| `code` (status) | On the screen (`readProblem`) |
|---|---|
| `signed_out` (401), `session_changed` (409), `forbidden`, `unsupported`, `inconsistent` (403) | `locked`: remove the catalog and the form |
| `invalid` (400), `taken` (409), both with `errors[]` | `fields` |
| `stale_version` (409), with `current` | `stale` |
| `not_found` (404), `request_reused` (409), `invalid_request` (400), `cross_origin` (403) | `refused` |
| `unavailable` (503), `failed` (500), no answer | `retry`: the same request again, same id |

Order of the checks in `answerProductChange`: origin → signed in → permission and capability → JSON object
→ `actor_id` → the shape of the body → the database, which checks the installation, the permission and
the values again. `cross_origin` compares the `Origin` header with `Host`; before 3B no Stock route had
such a check, they rely on `SameSite=Lax` cookies.

## 3. Rules to keep

- **Validation is the database's.** The app checks only shapes and text that PostgreSQL cannot store
  (`isStorable`: a zero byte, half a surrogate pair). Do not copy lengths or character rules: read `limits`,
  show `errors[]` with `describeFieldError`.
- **One request id per action**, made when the button is pressed. `useProductSave` keeps it while the same
  change is retried without an answer, and drops it after a refusal or when the values change.
- **Refresh.** `router.refresh()` after a change brings the same search, filter and page and keeps the
  state and focus. If the button that had the focus left with its row, the focus goes to the list. After a
  refusal or a lost answer, closing the window refreshes too.
- **Shared devices.** What a person types, or a file they choose, lives only in React state: never in
  `sessionStorage`, unlike scans. `useSessionGuard` hides everything when the page is hidden, asks
  `/api/products/access` on return, and removes it for another account. `ProductCatalog` also notices a
  list that Back took from the browser's memory, asks first, and refreshes it.
- **Do not stream catalog data** in a `Suspense` boundary or a `loading.tsx`: in a production build the
  streamed copy can stay hidden in the page after React takes over. `page.tsx` waits for the list. The
  development server rarely shows it: try screens with `next build` and `next start` too.
- **Fail closed.** Anything not understood is `unavailable`, never `ready`. Do not decide from the customer
  ID, the brand, the host or an environment variable.

## 4. For 3C: where the importer goes

Nothing is shown for it today: no link, no disabled button.

1. **Page:** `src/app/productos/importar/page.tsx`, with the same guard as `src/app/productos/page.tsx`
   (`getProductAccess` and `canManageProducts`; move the refusal into a shared component then). The bar marks
   "Productos" as current for every address below `/productos/`.
2. **Link:** beside "Agregar producto" in `src/components/products/ProductCatalog.tsx` (there is a comment).
3. **Routes:** `src/app/api/products/import/preview/route.ts` and `.../confirm/route.ts` through
   `answerProductChange`. A fixed segment wins over `[id]`. Send the parsed rows as JSON; `limits.max_rows`
   and `limits.max_bytes` come with the access.
4. **Codes to add** to `ProductErrorCode`, `REFUSALS` and `explainProductError`: `preview_unavailable`,
   `preview_mismatch`, `preview_stale`. Until then they come out as `failed`, which a screen would retry.
   A batch refused whole has `field: 'rows'` in `errors[]`.
5. **`describeFieldError`** has no text yet for `not_text`, `not_boolean`, `duplicate_in_batch`,
   `unexpected` and `not_an_object`: they come out as "Revisa este dato."
6. **`useProductSave`** is typed for `ProductSaved`; make the answer a type parameter for the confirmation.
   Do not send `request_id` to the preview function: it takes none.
7. **`isStorable`**: check every cell and report its row. In the shared route it is only
   `invalid_request`, without saying where.
8. After confirming, `router.push('/productos')` shows the new state: the page is never cached.
9. A code that is new **and** has a barcode of another product reports both; when the code already exists,
   a barcode that belongs to that same product is not a second error (3A's plan matches the row to it).

Tests to reuse: `isStandalone`, `keepProducts`, `overridePermission`, `clearOverrides` in
`tests/api/fixtures.ts`. The API and browser suites run on three installations, so a products test needs
both branches (`tests/api/product-admin.test.ts`, `tests/e2e/products.spec.ts`).

## 5. For 3A and the Platform

- 3A: no defect found; names, arguments, answers and error codes are as its hand-off says.
- Nothing pinned by the Platform changed in 3B: no migration, `supabase/module/` file, `labels.ts`,
  `label-lists.ts` or `movements.ts`. The pins of 3A's hand-off §10 are still what it must review.
- No new setting or dependency.

## 6. Rollout and rollback

1. The order of 3A's hand-off §11: migration live in Rhino production first, applied by the owner. Then this
   code may merge (merging deploys Rhino). Rhino users see no change.
2. A customer gets the section when its database has the migration and its app has this code. Either order is
   safe: without the migration, or with a failing lookup, the section is closed and the rest works.
3. Before the merge the owner must settle the open decisions of `PHASE-3A-VERIFICATION.md` §8.

Rollback: go back to the previous app version; the database stays. To close the section for a person or
everybody without a deployment, deny or remove `stock.manage.products` in Access: it takes effect on the
next request. Products already created stay.

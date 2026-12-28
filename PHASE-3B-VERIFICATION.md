# Phase 3B verification: the Productos screen

State on 2026-12-27, in the working tree on `main` `7279eea` on top of the uncommitted 3A changes, itself
**uncommitted**. The author ran everything below on this computer, on disposable local Supabase projects
with synthetic data. No hosted database, production setting, mail, printed label, deployment, publication,
commit, push, pull request or merge. This report does not approve a release; what is open is in §7.

Contracts for 3C, exact paths and rollout: [`docs/platform/phase-3b-handoff.md`](docs/platform/phase-3b-handoff.md).

**Later, on 2026-12-28:** both Phase 3 migrations were applied in Rhino production at the owner's request, and 3A, 3B, 3C and
the fixes were merged in one pull request (`docs/platform/phase-3-fixes-handoff.md`). This report keeps the state of its date.

## 1. Results

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | 3A present, signatures checked against its SQL | PASS | names, arguments and answers agree; the 7 files pinned in its hand-off §10 that exist here still have those SHA-256 |
| 2 | Permission and capability; page, reads and writes guarded apart; fails closed; Phase 2 schema works | PASS | `access.test.ts`; API "who may", "without the capability…"; replay without the migration (§3) |
| 3 | Page: search, filters, pages past 1,000, states, focus, exact codes, phone and desktop | PASS | `products.spec.ts`; screenshots |
| 4 | Create, edit, deactivate, reactivate; confirmations; field errors; conflicts | PASS | `products.spec.ts`, `product-admin.test.ts` |
| 5 | Narrow routes, own session, origin, request ids, safe errors, retry, shared device | PASS | the same two files |
| 6 | Inventory search unchanged; no inventory rights; place for 3C without a dead link | PASS | `products.test.ts` untouched; API "gives no right over the inventory"; hand-off §4 |

## 2. Environment

| Component | Version or revision |
|---|---|
| Stock | `7279eea` plus 3A and this change |
| Access / Rhino Code (read only, clean) | `9a96531` / `27254d7` |
| Next.js / React / auth-ui / Playwright | 16.5.3 / 19.3.1 / 0.10.2 / 1.66.0 |
| Node.js / Supabase CLI / psql / Docker / Chrome | 26.8.1 / 3.0.0 / 18.6 / 29.7.1 / 159 |

A copy of this tree without `.env*` files, on three projects of its own (`rhino-stock-test-p3b`,
`rhino-stock-1b-p3b-customer-a`, `-b`, ports 5945x, 5981x, 5982x). It differs from the tree only in the
project name and ports of three `config.toml` (compared at each copy). The three projects were removed at the
end, with their volumes. Docker was not running: starting it also started this computer's other local
projects, which were left as they were.

## 3. Suites, on the final files

| Command | Passed | Failed | Skipped |
|---|---|---|---|
| `npm test` | 148 | 0 | 0 |
| `npx tsc --noEmit`, `npm run lint` | clean | | |
| `npm run test:builds` | 9 of 9 builds as expected | 0 | 0 |
| `npm run test:api` (Rhino replay) | 51 | 0 | 1 |
| `npm run test:e2e` (Rhino replay) | 130 | 0 | 0 |
| `npm run test:standalone:api -- customer-a` | 52 | 0 | 0 |
| `npm run test:standalone:e2e -- customer-a` | 130 | 0 | 0 |
| `npm run test:standalone:api -- customer-b` | 62 | 0 | 0 |
| `npm run test:standalone:e2e -- customer-b` | 145 | 0 | 0 |
| `npm run test:integration` | 11 + 4 in the browser + 6, network guard | 0 | 0 |
| Without the migration: `npm run test:api` | 51 | 0 | 1 |
| Without the migration: `playwright test products.spec.ts navigation.spec.ts labels.spec.ts` | 25 | 0 | 0 |
| Production build of B (`next build`, `next start`): `products`, `navigation`, screenshots | 29 | 0 | 0 |
| The same, three tests about sessions and Back, 10 times each | 30 | 0 | 0 |

Before the change, `npm run test:standalone:api -- customer-b` gave 50 of 50; no other suite had a baseline
run in this phase. The Rhino replay, A and B ran at the same time, each with its own database, port and build
directory; suites that share a database ran one after another.

The one skip in the replay is from before: "a request for another host is refused by a per-customer
installation" does not apply to Rhino's compatibility mode.

"Without the migration" is the Rhino replay built without `20261227000001`, so with none of 3A's functions:
the app of 3B on the schema that production should have today (production itself was not read).

## 4. What the new tests prove

**API, customer B** (`tests/api/product-admin.test.ts`, 12): zeros, inner spaces and case kept; a code that
differs only in case, or a repeated barcode, refused naming the other product; all field errors at once;
clearing; metadata, id and `created_at` kept; two edits at once, one wins and the other gets the current
product; the same request twice is one product and one answer, and a late repeat does not undo a later
change; inactive products leave the search and new labels, and return. Admin and a granted viewer may;
a denied super admin, editor, QA, approver, viewer, roleless and signed out may not, and the same signed-in
session stops when its grant is removed. A granted viewer gets 403 on 16 inventory requests and on the
database functions themselves. Foreign origin, other actor, numbers instead of text, missing fields, a code in
an edit: refused. 1,205 products read page by page without gaps while another is inserted. After every
refusal the products, pieces, history, counts and change record are compared and are the same.

**The capability**, four ways on B: it fails, another source is recorded, part of the migration is missing,
the function does not exist. Each time the section closes with its reason and Racks, Etiquetas QR,
Inventario, Movimientos and the product search answer.

**Browser, customer B** (`tests/e2e/products.spec.ts`, 16): creation with the keyboard alone at 390 and
1280 px, Escape, focus returned; errors tied to their field; double tap; lost answer; clearing asks;
simultaneous edit on a 390 × 560 screen; deactivation with the filter on; address, Back and pages; empty,
no results, loading, failure; permission lost and account changed in the middle of an edit; return to
the tab, with and without connection; Back after another person signed in. One journey goes from a new
product to its label, scanned by the camera into a rack, an edit and a deactivation (pieces, history and
counts identical), the piece page, the search that no longer offers it, and the reactivation.

**A and the replay:** nothing in the bar for any role, `/productos` says why, every route answers 403
`unsupported` for all seven roles, products and pieces unchanged, choosing and printing work.

**Isolation** (`isolation.test.ts`, one test added): a product created in B does not appear in A; A
refuses; A's session is no session in B's product routes.

The bar with five links fits 320 and 390 px (`navigation.spec.ts`).

## 5. Failed attempts

- First API run on B: 59 of 62. Three mistakes of the new tests: `metadata` is part of the version, a product
  with pieces cannot be deleted, and another recorded source is `unsupported`, not `inconsistent`.
- First browser run of the new file: 14 of 16. The new tests expected a second error for a barcode of the
  same product, and a selector matched three elements.
- First complete browser run on B: 144 of 145. `registrar.spec.ts` lists the links of the bar and did not
  expect "Productos". The expectation changed for B only; no app code did.
- ESLint refused a state change in an effect and a ref read while rendering; both were restructured.
- Production build (`next build`, `next start`): 28 of 29, a real defect that the development server had shown
  only once, as an unexplained double match. The list was streamed in a `Suspense` boundary. When React drew it
  before the streamed copy was put in place, that copy stayed in the page, hidden, also after the catalog was
  taken away from another account. The boundary is gone, two tests look for a second copy, and every suite of
  §3 was run again.
- One run of integration did not start: a waiting loop of the author's own script never ended. The script was
  corrected; nothing of the repository was involved.
- On a phone the notice of a simultaneous edit could be above the visible part of the window. It now scrolls
  into view, and the test checks it.

## 6. Screenshots

Synthetic data, production build, in `docs/platform/phase-3b/`: `telefono-{lista,agregar-repetido,borrar,
cambio-simultaneo,desactivar}.png`, `escritorio-{lista,cambio-simultaneo,lista-oscuro}.png`.

## 7. Open decisions and limitations

**For the owner, before release:** the three of `PHASE-3A-VERIFICATION.md` §8 are still open. The screen
makes the first visible: on upgrade, every super_admin and admin of a standalone customer gets "Productos".

**Choices made here** (easy to change): 50 per page, forward pages plus the browser's Back; the catalog is
hidden while its tab is hidden; closing a form with something written asks; product routes check the
`Origin` header, which no other Stock route does.

**Limitations:**

- Two windows side by side: the old catalog stays on the screen until its window gets the focus. A change
  sent from it is refused.
- After the catalog is taken away, its data is no longer in the page's elements, but the browser may keep the
  original page source in memory until **"Recargar la página"**: this protects the screen, not against
  somebody with developer tools on the same browser.
- The Back button leaves a half-written form without asking, as everywhere in Stock.
- Another field changed meanwhile, a hidden `metadata` one included, makes an edit stale: safe, but asks again.
- After a lost answer, changing the values and saving is a new request. If the first one had been saved, the
  person sees a conflict or a stale edit, never a silent overwrite.
- No screen shows who changed a product; the database records it.
- Only Chrome on this computer, with the phone simulated. No Safari, real phone, screen reader or hosted
  project was tried.
- 3A's database suites were not run again: no SQL or installer file changed. (They were on 2026-12-28, with the
  Phase 3 fixes, and so were this phase's tests: `docs/platform/phase-3-fixes-handoff.md`.)

## 8. Changed paths

New: `src/app/productos/page.tsx`; `src/app/api/products/{route.ts,access/route.ts,[id]/route.ts,[id]/active/route.ts}`;
`src/app/lib/products/{access,client,errors,filters,list,server,values}.ts` and
`{access,client,errors,filters,values}.test.ts`; `src/components/products/{ProductActive,ProductCatalog,ProductDialog,ProductForm,ProductSearch,ProductText}.tsx`,
`{useProductSave,useSessionGuard}.ts`; `src/types/products.ts`; `tests/api/product-admin.test.ts`;
`tests/e2e/products.spec.ts`; `docs/platform/phase-3b-handoff.md`; `docs/platform/phase-3b/*.png`; this file.

Changed: `src/app/lib/auth/permissions.ts`, `src/components/MainNav.tsx`, `tests/api/fixtures.ts`,
`tests/e2e/{navigation,registrar}.spec.ts`, `tests/standalone/isolation/isolation.test.ts`,
`docs/user-guide.md`. Also, over 3A's own edits: `README.md`, `.claude/skills/rhino-stock/{SKILL,platform}.md`,
`docs/platform/{phase-3-dependencies,production-compatibility}.md`.

Not touched by 3B: SQL, `supabase/module/`, the installer, `package.json`, `GET /api/inventory/search`, 3A's
report and hand-off, the sibling repositories.

## 9. Rollout and rollback

Migration live on Rhino first, then merge (which deploys), then customers. Back: the previous app version, or
deny `stock.manage.products` in Access without a deployment. Details: hand-off, §6.

## 10. For the next agent (3C)

Start with `docs/platform/phase-3b-handoff.md`: where the import goes, the shared validation, the error codes and
how the list refreshes. Nothing on the screen announces the import yet. Work on top of this uncommitted tree, do
not edit the 3A migration if any database has applied it, do not stream catalog data, and try the screen with a
production build as well as the development server. No SQL or pinned input problem was found for 3A or Platform;
Platform must pin Stock again after the merge, as 3A's hand-off says.

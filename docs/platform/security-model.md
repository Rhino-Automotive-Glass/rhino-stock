# Stock security model

Applies to both paths. Enforced in PostgreSQL; the app and API repeat the checks for good messages,
never instead of them. Checked by `supabase/module/checks/security.sql` (`stock-db.sh security`,
`npm run test:security`), by `tests/standalone/db/registration.sql`, and on the Rhino replay by Rhino
Code's `security-invariants.sql` (`npm run test:db`).

## Rules and how each is enforced

| Rule | Enforcement | Checked by |
|---|---|---|
| RLS on every table | `ENABLE ROW LEVEL SECURITY` on all Stock tables, incl. `private.*` and `stock_products` | security.sql §1 (all `public`; Stock's `private`) |
| No anonymous access | no privilege for `anon` on any Stock relation; no function executable by `anon`/`PUBLIC` | security.sql; registration.sql "anon cannot …" (42501) |
| Least privilege, explicit grants | `REVOKE ALL … FROM PUBLIC, anon, authenticated, service_role`, then only what the app needs: `SELECT` on pieces/events/views; column-level `INSERT/UPDATE` on `product_stock`; areas/racks `SELECT, INSERT(name…), UPDATE(name…), DELETE` (RLS: `manage.racks`) | security.sql (privilege lists), catalog fingerprint (exact grants) |
| No reliance on legacy default privileges | every Stock grant is explicit; the baseline revokes Supabase's defaults; `service_role` gets nothing | security.sql "no service_role privileges"; equivalence allowlist documents the Rhino difference |
| Pieces writable only through RPCs | no `INSERT/UPDATE/DELETE` for `authenticated` on `stock_pieces`, `stock_piece_events`, `private.*` | security.sql; registration.sql "no direct piece writes" |
| Blind counts | `product_stock` count/actor columns not selectable; reads through `stock_manual_counts()` which masks the other person's count; `contado_por_2` not writable; first/second counter checked by trigger | security.sql; `tests/db/integrity.sql`, `stock_pieces.sql` |
| `SECURITY DEFINER` functions authorize themselves | each public definer function calls `private.stock_actor(action, resource)` (→ `user_has_permission`) or `private.stock_check_product_reader()` or checks `auth.uid()` | security.sql "public Stock definer functions contain an authorization call" |
| Pinned `search_path` | every Stock function `SET search_path = ''`, schema-qualified names | security.sql |
| `private` hidden | no `USAGE` on schema `private` for API roles; no private function executable by them | security.sql |
| Views do not bypass RLS | all five views `security_invoker = true` | security.sql |
| No hard-coded identities | no UUID literal and no `rhinoautoglass` in any Stock function body | security.sql |
| No service role in the frontend | the app uses only the anon/publishable key and the user's session (`src/app/lib/supabase/*`); a build with any other key stops (`src/app/lib/deployment/project.ts`) | `project.test.ts`, `npm run test:builds`; `.env.local` holds only `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY` (+ an npm token for the private package) |
| Actor attribution by the database | actor e-mail from `auth.jwt()`, never from the request; API also rejects `actor_id ≠ session user` (409) | `tests/db/integrity.sql`, API suite |
| Product search authorized | `search_stock_products` requires sign-in + create/adjust/print; product tables have no API privileges | products suites, API suite |
| An imported file is data, never instructions | read in memory by the server after the session, the origin and the permission; bytes, decompressed size, parts, rows, cell length and time limited; formulas, macros, links, hidden content, entities refused; no value of it in a log; the database gets rows as data and validates them; an unread cell can never be confirmed | `src/app/lib/products/import/*.test.ts`; `tests/api/product-import.test.ts` |
| Product administration authorized | each of its functions checks sign-in, the installed source (`private.stock_check_product_admin`) and `stock.manage.products` (`private.stock_actor`), and writers check the permission again once they hold the lock; the rhino source refuses everyone; metadata is never in an answer or an error | security.sql §8b; `tests/standalone/db/product_admin.sql`, `tests/db/product_admin_refused.sql`, `tests/standalone/product-concurrency.sh`, `product-rpc.test.ts` |
| Cancelling withdraws a review for real | `discard_stock_product_preview` has the same checks as confirming, acts only on the caller's own preview, and waits for a confirmation of the same preview on its row: one of the two wins. Another person's, an unknown and a cleaned-up preview get the same refusal | security.sql §8b; `tests/standalone/db/product_preview_discard.sql`, `product-concurrency.sh`, `product-rpc.test.ts`; `tests/api/product-import.test.ts` |
| Import previews do not stay | erased when cancelled; expired ones deleted by `private.stock_purge_product_previews`, owner only, at most 10,000 per call, never a live one, an answer or the change record | `product_preview_discard.sql`, `tests/standalone/preview-cleanup.sh` |
| Changes to products attributable | one owner-only row per changed product in `private.stock_product_changes`: person, time, operation, changed fields, request and preview | security.sql §6; product_admin.sql |

## What changed in Phase 1B

- The search no longer forwards the user's access token to another application.
- New objects follow the rules above; the standalone baseline reproduces production's grants except
  `service_role` (not granted).
- Security check covers Stock's own `private` tables; it reports (does not fail on) other modules'
  private tables without RLS — currently Access's `private.platform_migrations` and `private.pending_user_removals`, which live in an
  unexposed schema. Reported to the Access owner (see PHASE-1B-VERIFICATION.md, concerns).

## Integrity fixes preserved (20261219000001, 20261219000002)

Covered by the existing suites — database (`tests/db/*.sql` + two-session checks), unit
(`allPages`, scan queue), API and browser — every one of which passes on the Rhino replay (Path B)
and on both module installations (customer A and B; see PHASE-1B-VERIFICATION.md):
pending operations bound to their user; atomic registration (print + place); no duplicate pieces on
replay; screen pick-ups validate the rack under lock; blind counts in the database; independent
first/second counts; counter attribution by the database; print requests keep identity; immutable
put-down retries; historical rack ids and areas on events; rename/name reuse safety; deleted racks
need an explicit destination; stale edits/approvals rejected; large lists complete (pagination);
hand totals beyond the 1000-row limit; the 200-piece limit.

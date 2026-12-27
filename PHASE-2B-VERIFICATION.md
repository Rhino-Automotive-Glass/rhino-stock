# Phase 2B verification: Stock deployment, labels and app isolation

State on 2026-12-26, on branch `feat/phase-2b-deployment` from `main` `80d51a0` (uncommitted when this was
written). Everything below ran on this computer against disposable local Supabase projects with
synthetic data. No live project, production email, Vercel change, package publication, commit,
push, merge or deployment.

**Update, before the merge (2026-12-26).** auth-ui 2C was published as `0.10.0`; this checkout now
depends on `^0.10.0`, resolved from GitHub Packages by a clean `npm ci`. The suites were run again here
with it (§12). Sections 2, 5 and 6 describe the earlier run in a disposable copy with the 2C tarball.
**Before merging, Rhino's settings must exist in Vercel** (`docs/deployment/README.md`, rollout). The
Phase 1C release approval was **PENDING** at handoff; nothing here approves it.

## 1. Results

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Inventory of fixed hosts and branding; Spanish and mobile behaviour kept | PASS | §3; the unchanged browser suites (390 px and 1280 px cases) pass for Rhino, A and B |
| 2 | Shared deployment contract and 2C package in proxy, clients, callback, recovery, sign-out; branding everywhere; Access link; standalone search local | PASS | §4; `src/app/lib/deployment/`; API and browser suites on A and B; B never contacts anything off this computer (network guard, §5.6) |
| 3 | Deployment-aware labels and scanning; legacy Rhino labels for Rhino only; foreign label refused before any lookup or change | PASS | `src/app/lib/pieces/qr.ts`; unit (9), `tests/e2e/foreign-labels.spec.ts` (7 per installation), isolation `scan.spec.ts` (4) |
| 4 | Phase 1C inputs untouched | PASS | 27/27 pinned files byte-identical to `release.lock.json` (§7) |
| 5 | Roleless user no longer shown as viewer; three states; database unchanged; view-denial documented | PASS | `src/app/lib/auth/role.ts`; unit (4), `identity.readonly.spec.ts`, isolation; `tests/standalone/db/view-denial.sql` on A and B |
| 6 | Test harness: configurable origin, derived cookies, existing commands kept, target mode, read-only vs destructive helpers, simultaneous A and B | PASS | §5; `tests/app/`, `tests/serve.sh`, `tests/api/{session,fixtures}.ts`, `tests/target/run.sh` |
| 7 | Target path refuses absent or mismatched ownership before any write | PASS | unit 10/10 (`tests/app/target.test.ts`), live 19/19 with Stock's data unchanged (§5.5) |
| 8 | Consuming 2C: tarball verified, installed in a disposable copy, consumer tests and builds there | PASS (copy only) | §6 |
| 9 | Clean install resolving the published package | PASS | `npm ci` with auth-ui 0.10.0 (§12). The 2C report records no independent review of that release |

## 2. Environment

| Component | Version |
|---|---|
| Node.js / npm | 26.8.1 / 11.19.0 |
| Next.js / React | 16.5.3 / 19.3.1 |
| `@rhino-automotive-glass/auth-ui` | `0.10.0-phase2c.1` (local tarball, disposable copy only) |
| `@supabase/ssr` / `@supabase/supabase-js` | 0.8.0 / 2.93.3 |
| Supabase CLI / psql / Docker | 3.0.0 / 18.6 / 29.7.1 |
| Playwright / Chrome | 1.66.0 / 159.0.8154.113 |
| Access | `f1372c2` (from `git archive`, a disposable copy; the sibling checkout has 45 uncommitted files and was not used or changed) |
| Rhino schema replay | `../rhino-product-code-description/supabase/e2e/schema.sql`, read only (`RHINO_SCHEMA`) |

### Where it ran, and why not in this checkout

- **Disposable copy:** `scratchpad/p2b/rhino-stock`, an rsync of this working tree without env
  files, `node_modules`, build output or state, with the 2C tarball installed. Only there is the
  `/deployment` entry available.
- **Own project IDs and ports:** the copy uses `rhino-stock-1b-p2b-customer-a/-b` (API/DB
  59711/59712, 59721/59722) and `rhino-stock-test-p2b` (59441/59442), because the Phase 1B stacks of
  this checkout (`rhino-stock-1b-*`, `rhino-stock-test`) were already running and are not mine.
- **App ports shifted by 10 in the copy:** another agent's Platform deployment
  (`/private/tmp/brilliant-deploy-*`) was serving Stock and Access on 3201, 3202 and 3301–3303.
  Those processes were not started by me and were not stopped or contacted. In the copy only,
  3100/3201/3202/3301/3302 became 3110/3211/3212/3311/3312. That substitution also touched the
  copy of the pinned `tests/standalone/db/registration.sql` (its `^http://localhost:320[12]$` became
  `321[12]`). The pinned file in this checkout is unchanged. The contract ports (3201/3202) were not
  exercised.

## 3. Inventory of fixed hosts and branding (before → after)

| Place | Before | After |
|---|---|---|
| `src/app/layout.tsx`, page metadata (`etiquetas`, `etiquetas/imprimir`, `movimientos`, `racks`, `p/[id]`) | "Rhino Stock" titles, Rhino description | `branding.title`, `pageTitle(branding, section)` |
| `(auth)/layout.tsx` | Rhino title, windscreen background | `branding.productName`, `branding.authBackground` (neutral `/branding/auth-background.svg` by default); subtitle "Sistema de Inventario" kept |
| Auth pages, callback, proxy, clients, sign-out | 0.9 shared Rhino cookie, any host | `deployment={installation.auth}` everywhere; `getAuthCookieOptions(host, installation.auth)`; sign-out `scope: 'local'` outside Rhino |
| `PageShell`, footer | box mark, "Rhino Stock", "Rhino Stock - Gestion de Inventario" | `BrandMark` (configured logo or the same box), `branding.productName`, same footer text pattern |
| Scanner messages | "Este código no es una etiqueta de Rhino Stock" | product name from branding; new foreign-label message |
| Labels | `pieceUrl` → `https://stock.app.rhinoautoglass.mx/p/<id>` | `labelUrl(id, installation)`; Rhino byte-identical |
| User menu | — | "Ir a `<name>` Access" when `NEXT_PUBLIC_ACCESS_URL` is set |
| `next.config.ts` | Rhino `vercel.app` redirect for everyone | redirect only for `rhino`; settings validated at load; remote image hosts from https brand images |
| Test utilities | port 3100, Rhino cookie host, production label URL | `tests/app/instance.ts`; origin, cookies, labels and name per instance |
| Storage | — | no storage URLs in Stock; nothing to change |

Spanish texts are unchanged except the new ones: "Esta etiqueta es de otro inventario. No se registró
nada.", "Sin rol asignado", "Rol no disponible", "Sin sesión", "Ir a … Access".

## 4. Behaviour by installation (as tested)

| | Rhino replay (`tests/stack`) | Customer A | Customer B |
|---|---|---|---|
| Settings | `rhino`, `rhino-legacy`, Stock `https://stock.app.rhinoautoglass.mx`, profile `rhino` | `customer-a`, host-only, Stock `:3201`→`:3211`, Access `:3301`→`:3311`, brand "Alfa" | `customer-b`, host-only, `:3202`→`:3212`, Access `:3302`→`:3312`, neutral |
| Product source | Rhino Code replay | Rhino-compatible (synthetic `product_codes`) | standalone |
| Name shown | Rhino Stock | Alfa Stock | Stock |
| Labels print | production Rhino URL (unchanged) | its own origin | its own origin |
| Printed Rhino label scanned | its own piece | refused as foreign | refused as foreign |
| Host check | none (0.9) | 400 for any other host | 400 for any other host |

## 5. Commands and totals

All in the disposable copy, `ACCESS_REPO=<copy of rhino-access f1372c2>`.

### 5.1 Static checks and unit tests

| Command | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean |
| `npm test` | **113/113** (73 earlier + deployment/branding/examples 17, QR 9, roles 4, harness 10) |

### 5.2 Builds (each into `.stock-test/<name>/next` with `STOCK_DIST_DIR`, clean environment `env -i`)

| Settings | Result |
|---|---|
| Rhino (`rhino.env.example` values, synthetic Supabase) | PASS, 33 routes; `rhino-stock.vercel.app` redirect present |
| Customer A, customer B, hosted example | PASS, 33 routes each; no redirect |
| Cross-check of the four outputs | each holds its own Supabase URL and anon key (12 client files); **0** values of the other three (Supabase URL, anon key, origin, cookie prefix) |
| No settings | refused: `AuthDeploymentError: NEXT_PUBLIC_CUSTOMER_ID: is required` |
| Seven bad configurations | all refused: no site URL; no anon key; Rhino domain for another customer; http outside loopback; site ≠ Stock; origin with a path; shared cookie on `vercel.app` |

The Rhino origin string appears in every client bundle as a constant of `installation.ts`; it is used
only when the customer ID is `rhino` (unit and browser tests).

### 5.3 Standalone suites per customer

| Command | Customer A | Customer B |
|---|---|---|
| `bash tests/standalone/env.sh test-db <c>` | PASS: 9 SQL suites (incl. new `view-denial.sql`), concurrency, security | PASS: same 9, concurrency, security |
| `bash tests/standalone/env.sh test-api <c>` | **50/50** | **50/50** |
| `bash tests/standalone/env.sh test-e2e <c>` | **129/129** | **129/129** |
| `npm run test:security -- <c>` | PASS | PASS |

### 5.4 Rhino replay (`tests/stack`, app on 3110 in the copy)

| Command | Result |
|---|---|
| `npm run test:db` (`RHINO_SCHEMA=…`) | PASS ("All database checks passed", concurrency) |
| `npm run test:api` | **49 pass, 1 skipped** (the host-check test, by design: Rhino keeps the 0.9 behaviour) |
| `npm run test:e2e` | **129/129**; the printed Rhino label is accepted as its own |

### 5.5 Pre-provisioned target path

| Check | Result |
|---|---|
| `tests/app/target.test.ts` (no Docker; injected reads) | **10/10**: complete rhino-stock and platform targets accepted with exactly one `BEGIN READ ONLY` query; every refusal before that query where the evidence is outside the database; never prints a token or key |
| Live refusals against customer B (`scratchpad/p2b/target-checks.sh`) | **19/19**: a complete target accepted; refused: remote origin, `127.0.0.1` origin, missing field, `rhino`, other customer, another owner file, another workdir, other product source, other Stock URL, other Access URL, absent owner file, wrong ownership kind, absent target file, relative path, owner file mode 644, target plus stack set, destructive fixtures imported; Stock's data, permissions, app URLs and the database marker unchanged (same md5 before and after) |
| `STOCK_TEST_TARGET=<B's target> npm run test:target` | **API 6/6, browser 4/4**; Stock's data unchanged (md5 before = after). Signing in writes Supabase Auth sessions, as any sign-in |

### 5.6 Two installations side by side (`npm run test:integration`)

Both apps running at the same time from one checkout, each with its own build directory.

| Part | Result |
|---|---|
| `ISOLATION_PHASE=both` | **11/11**: own settings, titles and build dirs; own products (leading zeros `000123`); identical piece IDs 1–3 with other products; piece pages; label origins and foreign reading; overrides (A's print denial does not reach B); sessions do not cross, both apps' cookies together, A's token under B's cookie name refused; other hosts 400; CSV export and movements own work only; roleless shown "Sin rol asignado"; each build output holds nothing of the other |
| `scan.spec.ts` (Chrome, fake camera) | **4/4**: B's label in A, A's label in B, a printed Rhino label in A and in B: refused, no `/api/pieces` request, both databases unchanged |
| `ISOLATION_PHASE=final` | **4/4**: each database only its own work; registrations (`stock` and `access` URLs), separate accounts and signing keys |
| Network guard | PASS: 28 Node.js processes guarded; only 4 Next.js dev version checks to `registry.npmjs.org` (refused), nothing else |

### 5.7 Phase 1B/1C regression suites

| Command | Result |
|---|---|
| `npm run test:integrity` | not recorded in this run; see §12 |
| `npm run test:access-ledger` | not recorded in this run; see §12 |

### 5.8 Failed attempts and retries

| Attempt | What failed | Cause | Fix |
|---|---|---|---|
| `npm test` (first) | 108/109 | target test passed a field as `undefined`; the parser counted it as present | parser treats `undefined` as missing |
| `npx tsc` | 4 errors | `delete` on a typed `process.env` copy in the isolation tests | `stackInstance()` helper |
| `bash -n tests/target/run.sh` | syntax error | `;;&` needs bash 4; macOS has 3.2 | plain `if`s |
| API A (first) | 48/50 | the new read-only test assumed viewers may search (they may not: 403) and that signed-out API calls answer 401 (the proxy answers 307) | test expectations corrected; app unchanged |
| Browser A (first) | 126/129 | brand and header checks compared exact text; the header link reads "`<name>` StockSistema de Inventario" | substring match, as the original regex did |
| Build output check (first) | script error | zsh arrays start at 1 | rerun as a bash script |

After the fixes every suite above was rerun from the start; the totals are those reruns.

## 6. auth-ui 2C dependency

- Tarball `rhino-automotive-glass-auth-ui-0.10.0-phase2c.1.tgz` from `../rhino-auth-ui/.local/phase-2c/`:
  SHA-256 `6e975ce2c0d8dfa1ed7903885e305bf5ead3297bb022960c0f980a9852218bde`, as in its
  `PHASE-2C-VERIFICATION.md`; installed in the copy only (`npm install <tgz>`), lockfile integrity
  `sha512-RzHo6dx4…UvQ4w==` matches.
- During that run the tracked `package.json` and `package-lock.json` kept `^0.9.2`: no file path or
  unpublished resolution was written.
- **Done since (§12).** The update planned then, after the reviewed release is published to GitHub Packages:**
  `npm install @rhino-automotive-glass/auth-ui@<reviewed version>` with `NPM_TOKEN`, commit
  `package.json` and `package-lock.json` (resolved from `npm.pkg.github.com`), then on a clean
  checkout `npm ci && npx tsc --noEmit && npm run lint && npm test && <rhino settings> npm run build`
  and the suites of §5. Only then can this branch be reviewed for merge.
- Stock uses only public exports (`/deployment`, `/server`, the screens' `deployment` prop) and
  copies no auth internals.

## 7. Phase 1C inputs

All 27 files pinned for Stock in `brilliant-platform-database/release.lock.json` (revision `b54a26c`)
were hashed in this checkout at the end of the work: **27 identical, 0 changed**. No pinned file was
edited; `labels.ts` (`pieceUrl`, `formatPieceNumber`, `parseTypedPiece`, `parseScannedPiece`),
`label-lists.ts` and `movements.ts` keep their exports. The deployment-aware code is a separate
module at the app boundary (`src/app/lib/pieces/qr.ts`), whose Rhino output is tested to equal
`pieceUrl`. Callers traced: `pieceUrl` was used only by `LabelSheet.tsx`, `parseScannedPiece` only by
`Scanner.tsx`; both now use `qr.ts`. `parseScannedPiece` stays exported and is no longer called by
the app. No new Platform candidate is needed for these files; the release lock and historical
migrations were not touched.

## 8. Open decisions (owners)

1. **`stock.view.inventory` denial.** A role holder with an explicit per-user denial still reads
   inventory, pieces and history (read policies check the role level). Recorded in
   `tests/standalone/db/view-denial.sql`; grants, RLS and historical SQL unchanged.
2. **Old label origins after a customer changes its Stock address.** Only the current origin is
   accepted (Rhino also its printed origin). Accepting more origins needs a decision and a setting.
3. **Rhino in deployment mode.** Rhino stays `rhino-legacy` (no host check, shared 0.9 cookie).
   Moving it signs every user out once.
4. **Sign-out scope.** Global for Rhino (unchanged), this browser only for other installations.
   Access should agree.
5. **`connected_apps.access`.** Stock's target check compares it; the Platform must set it.
6. **Phase 1C approval** (pending) before formal integration.

## 9. Not tested

- A Platform-provisioned target (`brilliant-platform` ownership) end to end: only with synthetic
  evidence in unit tests. The running Platform deployment belongs to another agent and was not used.
- Email links (signup, recovery, invite) in deployment mode; no email was sent.
- Hosted HTTPS, Vercel previews, the shared cookie mode on a real customer domain (auth-ui's
  contract tests cover it; Stock only refuses bad domains at build).
- Access's ports 3301/3302 (Stock's 3201/3202 were used in §12).
- Access apps themselves (Stock only links to them).
- Real printing and phone cameras (synthetic QR images on Chrome's fake camera).
- `tests/standalone/legacy` (the second Rhino replay project).

## 10. Files changed

New: `src/app/lib/deployment/{env,installation,branding,index}.ts` and tests (installation,
branding, examples), `src/app/lib/pieces/{qr,scan-messages}.ts`, `qr.test.ts`,
`src/app/lib/auth/role.ts`, `role.test.ts`, `src/components/BrandMark.tsx`,
`public/branding/auth-background.svg`, `tests/app/{instance,target,cli}.ts`, `target.test.ts`,
`tests/api/fixtures.ts`, `tests/api/target.readonly.test.ts`, `tests/e2e/foreign-labels.spec.ts`,
`tests/e2e/identity.readonly.spec.ts`, `tests/standalone/db/view-denial.sql`,
`tests/standalone/isolation/{scan.spec.ts,playwright.config.ts}`, `tests/target/run.sh`,
`docs/deployment/{README,legacy-labels}.md` and four `*.env.example`,
`docs/platform/phase-2b-handoff.md`, this file.

Changed: `next.config.ts`, `tsconfig.json` (exclude `.stock-test`), `package.json` (scripts only),
`.gitignore`, `eslint.config.mjs`, `src/proxy.ts`, Supabase clients, callback, auth pages and layout,
`actions.ts` (sign-out scope), `user.ts`, root layout and page metadata, `racks` and
`lista-inventario` pages, `PageShell`, `UserMenu`, `LabelSheet`, `Scanner`, `ScanIn`, `ScanOut`,
`MovePieces`, `playwright.config.ts`, `tests/serve.sh`, `tests/api/{run.sh,session.ts}` and the API
tests' imports, `tests/e2e/{helpers,qr-video}.ts` and the specs' imports and origin/name checks,
`tests/standalone/env.sh` (Access URLs 3301/3302, ownership record and marker, `target`, view-denial
suite), `tests/standalone/isolation/{run.sh,isolation.test.ts}`, `README.md`,
`docs/platform/access-integration.md`, `docs/user-guide.md`, `.claude/skills/rhino-stock/*`.

## 11. Rollback

Before merge: discard the branch. After merge: redeploy the previous Vercel deployment; the added
Vercel settings can stay. No database change is part of Phase 2B.

## 12. Pre-merge run with the published auth-ui 0.10.0 (2026-12-26)

In this checkout, contract ports (3100, 3201, 3202), this repository's own disposable stacks, Access
`f1372c2` from `git archive`.

| Check | Result |
|---|---|
| `npm ci`, `npx tsc --noEmit`, `npm run lint` | clean; auth-ui 0.10.0 resolved from `npm.pkg.github.com` |
| `npm test` | 113/113 |
| `npm run build`, synthetic Supabase values, copies without env files | Rhino example: pass, `vercel.app` redirect present; customer B: pass, no redirect; no settings: refused (`NEXT_PUBLIC_CUSTOMER_ID: is required`) |
| Database suites: Rhino replay, customer A, customer B | pass |
| API: Rhino replay / A / B | 49 pass, 1 skipped by design / 50/50 / 50/50 |
| Browser: Rhino replay / A / B | 129/129 / 129/129 / 129/129 |
| `test:integrity` A, B | 35/35 each |
| `test:access-ledger` A, B | 17/17 each |
| `test:integration` | pass, network guard included |
| `test:target` on customer B | API 6/6, browser 4/4 |
| Phase 1C pinned files | 27/27 identical |

Two suites failed on their first run and passed when rerun whole: API A (49/50, `ECONNRESET` in
`labels.test.ts`) and the Rhino browser suite (128/129, a 30 s timeout in `foreign-labels.spec.ts`).
Production builds were running beside them then (load average 46), the probable cause, not a proven
one. The Rhino browser rerun was split in two shards on two separate replay databases (74 + 55).

Not repeated here: the 19 live target refusals (§5.5; the unit tests cover the refusals) and the seven
bad-configuration builds (§5.2).

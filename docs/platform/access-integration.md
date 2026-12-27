# Access ↔ Stock installation contract

What Stock requires from Access, how it checks it, and what happens when it is missing.
Access's side of the same contract: rhino-access `docs/platform/phase-1b-handoff.md` and
`docs/platform/authorization-contract.md`.

## Required Access version

| Item | Value |
|---|---|
| Access baseline | `20261220002000` (`supabase/baseline/access.sql`) |
| Minimum Access migration | `20261221000000_access_module_registry.sql` (registration API) |
| Contract name recorded by Stock | `access-authorization-v1+registry-v1` |
| Tested against | rhino-access `3f107aa` (Phase 1A merged; earlier runs: `31054b0` + the same files uncommitted). sha256 per file in `tests/standalone/.state/<env>.access` and in `PHASE-1B-VERIFICATION.md` |

## What `checks/access-contract.sql` verifies

Read-only, collects every problem before failing:

- Supabase: `auth.users`, `auth.uid()`, `auth.jwt()`, `auth.role()`; roles `anon`, `authenticated`, `service_role`; schema `private`.
- Access tables and the columns Stock reads: `roles(name, hierarchy_level)`, `user_roles(user_id, role_id)`, `permissions(app, action, resource)`, `role_permissions(role_id, permission_id)`, `user_permissions(user_id, permission_id, granted)`, `connected_apps(key, url, is_active)`.
- Functions with exact signatures **and result types**:
  `user_has_permission(text,text,text) → boolean`, `current_user_hierarchy_level() → integer`,
  `get_my_permissions() → record`, `private.access_register_app(…) → boolean`,
  `access_set_app_url(text,text)`, `access_set_app_active(text,boolean)`,
  `access_register_permission(…, text[]) → boolean`, `access_grant_role_permissions(…) → integer`.
- `EXECUTE` on the authorization functions for `authenticated`.
- The six roles with hierarchy level ≥ 10 (Stock's read policies use level ≥ 10).
- If Access's ledger `private.platform_migrations` exists: Access recorded at version ≥ `20261221000000`.

On success it sets `stock.install.contract_ok` and records the observed contract (JSON) in
`private.stock_module_state.access_contract`. On failure:

```
ERROR:  Stock cannot be installed: Access prerequisites are missing or incompatible
DETAIL: <one line per problem>
HINT:   Install Access (rhino-access, Phase 1A: baseline 20261220002000 and migration
        20261221000000 or later) on this database first. See docs/platform/access-integration.md.
```

The baseline refuses to run unless the check passed in the same transaction, so the check cannot be
skipped by running files by hand.

## Run-time authorization

Stock calls Access; it never decides who may do what by itself.

| Stock needs | Access provides |
|---|---|
| "may this user print labels?" | `public.user_has_permission('stock', 'print', 'labels')` — role grants ∪ individual grants, minus explicit denials; no `super_admin` shortcut |
| read access to inventory | policies `current_user_hierarchy_level() >= 10` (roleless users = 0 → nothing) |
| the app's permission flags | `rpc('get_my_permissions')` → `stock.*` keys |
| the actor's e-mail | `auth.jwt() ->> 'email'` (Supabase Auth) |

### Users without a role

Since Phase 2B the app shows a roleless user as **Sin rol asignado** (`src/app/lib/auth/role.ts`,
`src/app/lib/auth/user.ts`), never as "viewer": it tells a missing role (`none`), a failed lookup
(`unavailable`, shown as "Rol no disponible") and a signed-out request apart. The database is
unchanged: it gives them level 0 and no role grants, so they see no pieces, no history, no counts and
can do nothing — unless an administrator grants them an individual permission, which Access honours
(e.g. `stock.scan.inventory` lets them see racks and scan). Tested in
`tests/standalone/db/registration.sql`, `tests/standalone/db/view-denial.sql`, the API suite (`norole`
gets 403 on product search), `src/app/lib/auth/role.test.ts` and `tests/e2e/identity.readonly.spec.ts`.

### An explicit denial of `stock.view.inventory` (open policy decision)

Access resolves a per-user denial, so `user_has_permission('stock', 'view', 'inventory')` is false for
that person. Stock's read policies check only the role level (`current_user_hierarchy_level() >= 10`),
so a person **with a role** and that denial still reads the customer's inventory, pieces and piece
history, inside that customer's own database only. Recorded as it is in
`tests/standalone/db/view-denial.sql`; nothing was changed. Whether the denial must hide the
inventory is the owner's decision; changing it needs a new reviewed migration of the read policies
(and the assertions marked CURRENT POLICY in that test flip).

## Failure when prerequisites are missing

| Case | Result | Test |
|---|---|---|
| Empty Supabase project | refused, nothing created | `npm run test:prereq` |
| Access baseline without `20261221000000` | refused; DETAIL lists the missing registry functions; the hint names the migration | same |
| No product source configured | installer refuses before connecting | same |
| Product source `rhino` without `product_codes` | refused by the adapter guard | `products/rhino.sql` |
| Access present but a function with another signature/result | refused, DETAIL shows expected vs found | `access-contract.sql` |

## Access's provisioning ledger

`private.platform_migrations` belongs to Access's provisioner. It is optional for Stock's installer
(`scripts/stock-db.sh` only asks whether the table exists): an Access installation deliberately made
without it (`emit-install.sh`) is valid, and Stock's own ledger is then complete on its own
(integrity case 14). When it exists:

- Stock writes one row per Stock record (`module = 'stock'`, the file's base name, the same
  SHA-256), in the transaction that applies the file, with a plain `INSERT`;
- `checks/verify.sql` requires both ledgers to agree in both directions (versions, checksums,
  names) and reports every difference by version;
- Stock refuses a fresh install when the ledger already holds Stock rows (no Stock installed);
- the only Stock row ever updated is `registration`, by a guarded refresh (§7 of the
  [Phase 1C hand-off](phase-1c-handoff.md));
- Access's rows and other modules' rows are never read for Stock's checks, deleted, updated or
  reinterpreted (integrity case 15 compares them byte for byte before and after every operation).

### Where its definition comes from

Whoever installs Access creates the ledger first. In this repository that is only the test harness,
`tests/standalone/env.sh`. Access owns the definition and publishes it in its manifest,
`supabase/module.json` (rules: `docs/platform/phase-1c-handoff.md` in rhino-access):

```json
"provisioningLedger": {
  "version": 1,
  "file": "provisioning/platform-migrations.sql",
  "table": "private.platform_migrations"
}
```

`tests/standalone/access-contract.mjs` reads it, before anything is reset or installed, and checks:

| What | Accepted |
|---|---|
| Manifest | valid JSON, `module` = `access`, `schemaVersion` = `1` |
| Contract | an object, `version` = the number `1`, `table` = `private.platform_migrations` |
| `file` | a relative `.sql` path from the manifest's directory: no absolute path, `.` or `..` segment, backslash or URL; a regular, readable file inside that directory, not reached through a link |
| The SQL | has statements; no transaction control and no psql command (the caller owns the transaction); creates exactly the contract's table |
| Install plan (`scripts/db/install-plan.sh`) | starts with the manifest's baseline, in ascending order, reaches Stock's `requires.modules.access.minimumMigration`; each step a safe file with one `BEGIN;` and one `COMMIT;`; no step creates the ledger |

It hands `env.sh` one copy of what it checked, in a temporary directory, so what runs is what was
checked. The definition is never written in this repository and never read out of Access's shell
scripts: those may change or move. A comment-only change of the file needs nothing here; a new
contract `version` is refused until Stock supports it.

`env.sh` then creates the ledger in one transaction that also checks the table's columns and key,
applies each plan step with its record, and before Stock is installed compares Access's records with
the plan (version, name, checksum; no more, no less) and runs Access's contract check. After Stock it
checks that every other module's records are unchanged, that both ledgers agree on Stock's, and that
the recorded product source and registration are the installed files.

### Without the ledger: on purpose, or not at all

| | Asked for | Result |
|---|---|---|
| **Deliberately ledger-free** | `ACCESS_LEDGER=off` | Access from `emit-install.sh`, no `private.platform_migrations`; Stock keeps its own ledger. The contract is not consulted. The output says "on purpose" |
| **Contract missing, unsupported, malformed or unsafe; SQL file missing, unreadable or empty** | default | Refused before the database is touched |
| **The ledger SQL fails, or leaves another table** | default | Rolled back; neither Access nor Stock is installed |
| **Access already installed without the ledger** | default | Refused; run again with `ACCESS_LEDGER=off` if that is what it is |
| **Access already installed with the ledger** | `ACCESS_LEDGER=off` | Refused |
| Any other value of `ACCESS_LEDGER` | | Refused (empty = the default, `on`) |

A failure never selects a ledger-free installation. Until 2026-12-20 it did: `env.sh` read the SQL out
of Access's `access-db.sh` with `sed`, and when Access moved it, installed without the ledger and
reported success. Tests: `npm run test:access-ledger` (17 cases, on temporary copies of Access).

## Known cross-module gap

Access's own `tests/security.sql` rejects any view it has not reviewed, so on a combined Access +
Stock database it stops at Stock's five (`security_invoker`) views. Access's hand-off anticipates
this ("a combined installation needs Stock's own security check"). Run Access's check before
installing modules, and `stock-db.sh security` after. A shared, per-module reviewed list is a
Phase 1C item.

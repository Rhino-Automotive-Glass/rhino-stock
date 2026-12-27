# Phase 2B handoff: Stock deployment, labels and app isolation

For the Platform, Access and auth-ui agents and the reviewer. Evidence, totals and open decisions:
`PHASE-2B-VERIFICATION.md`. Settings and rollout: `docs/deployment/README.md`.

## What Stock now expects of an installation

- One build per installation, with the settings of `docs/deployment/README.md`. Stock is the site
  (`NEXT_PUBLIC_SITE_URL` = `NEXT_PUBLIC_STOCK_URL`); its Access is `NEXT_PUBLIC_ACCESS_URL`.
- Access's `public.connected_apps` rows: `stock` → the Stock origin, `access` → the Access origin.
  Stock's installer sets `stock` (`STOCK_APP_URL`); `tests/standalone/env.sh` sets `access` to
  `http://localhost:3301` (A) and `http://localhost:3302` (B).
- `@rhino-automotive-glass/auth-ui` with the `/deployment` entry (0.10.0, published):
  `authDeploymentFromEnv`, `getAuthCookieOptions(host, deployment)`, `createAuthProxy({deployment})`,
  `createAuthCallbackHandler({deployment})`, and the `deployment` prop of the three auth screens.
  Stock does not copy any of it.

## Running Stock's suites

All local, all synthetic. Never against a live project, never with `.env.local`.

| Command | What | Destructive for |
| --- | --- | --- |
| `npm test` | Unit tests: deployment settings, branding, labels/QR, roles, target checks, examples | nothing |
| `npm run lint && npx tsc --noEmit` | | nothing |
| `npm run test:builds` | Real `next build`s in a temporary copy: 5 bad settings refused without a trace of the key (secret key, service role, a secret in another setting, another project, local app with a hosted project); A, B, Rhino and a hosted customer built with only their own settings | nothing |
| `<rhino settings> npm run build` | Build with an installation's settings (`docs/deployment/rhino.env.example`, synthetic Supabase values) | nothing |
| `npm run test:standalone:db -- customer-a` (and `customer-b`) | `bash tests/standalone/env.sh test-db <customer>`: every DB suite, concurrency, security | that customer's own disposable stack |
| `bash tests/standalone/env.sh test-api <customer>` | Loads, serves on 3201/3202, every `tests/api/*.test.ts` | its own stack |
| `bash tests/standalone/env.sh test-e2e <customer>` | Loads, serves, every `tests/e2e/*.spec.ts` (Chrome) | its own stack |
| `npm run test:integration` | A on 3201 and B on 3202 **at the same time**: sessions, hosts, labels, CSV, overrides, roleless, build output; browser scans across installations; both databases afterwards | both own stacks |
| `npm run test:security`, `test:integrity`, `test:access-ledger` | unchanged Phase 1B/1C suites | own stacks / temporary projects |
| `npm run test:db`, `test:api`, `test:e2e` | the Rhino replay (`tests/stack`, app on 3100, Rhino compatibility settings) | `tests/stack` |
| `STOCK_TEST_TARGET=<file> npm run test:target [-- api\|e2e]` | Read-only suites against a pre-provisioned target, after ownership checks | nothing in Stock's data (sign-ins write Auth sessions) |

Ports: Stock A 3201, B 3202, Rhino replay 3100; Access A 3301, B 3302 (not started by Stock). Every
runner refuses a port that something already listens on, and never reuses a running server.

## Pre-provisioned targets (`STOCK_TEST_TARGET`)

For an installation that the platform (or `tests/standalone/env.sh`) already built and seeded with
the test fixture (`tests/standalone/fixtures/test-data.sql`: `<role>@example.test` users, products
`RQ00003GT`/`RS00170GT`, racks). Stock's suites never load, reset, reseed or truncate it:
`tests/api/fixtures.ts` (raw SQL, `resetRacks`, printing in the database) throws when imported in
target mode, and only `tests/api/*.readonly.test.ts` and `tests/e2e/*.readonly.spec.ts` run.

The target file (JSON, absolute paths, no secrets; unknown fields are refused):

```json
{
  "schemaVersion": 1,
  "customerId": "customer-b",
  "appOrigin": "http://localhost:3202",
  "accessOrigin": "http://localhost:3302",
  "productSource": "standalone",
  "supabase": { "workdir": "/abs/path/to/the/supabase/workdir" },
  "ownership": { "kind": "brilliant-platform", "ownerFile": "/abs/path/.local/customer-b/owner.json" },
  "brand": { "NEXT_PUBLIC_BRAND_NAME": "Beta" }
}
```

`kind` is `brilliant-platform` (the owner record `src/local.ts` writes) or `rhino-stock`
(`tests/standalone/.state/<customer>.owner.json`; `bash tests/standalone/env.sh target <customer>`
writes the target file). Before any request, sign-in or SQL, `tests/app/target.ts` checks, read-only,
and refuses on the first failure (exit status 2, a message naming the check, never a token or key):

1. the file: complete, `customerId` not `rhino`, both origins `http://localhost:<port>` and different;
2. the workdir and owner file: absolute, not links; owner file mode 600; owner's workdir, customer,
   project (`brilliant-1c-…` or `rhino-stock-1b-…`) and ports equal the workdir's `config.toml`; for
   the platform also `config` = sha256 of that `config.toml`;
3. Docker: `supabase_db_<project>` and `supabase_kong_<project>` running, labelled with the project
   and the workdir, bound to exactly those ports; the platform's recorded container ID if present;
4. `supabase status`: `127.0.0.1` and those ports only;
5. one read-only transaction (`BEGIN READ ONLY`, `default_transaction_read_only=on`): the database
   comment is the owner's marker (`brilliant-platform-database disposable <project> <token>` or
   `rhino-stock disposable <project> <token>`), the platform's recorded system identifier if
   present, `connected_apps` `stock` = `appOrigin` and `access` = `accessOrigin`,
   `private.stock_module_state.product_source` = `productSource`, all seven fixture users present.

Then `tests/serve.sh` builds the app with the target's settings (host-only cookies, its origins,
its brand) and the suites run. Refusals are unit-tested without Docker (`tests/app/target.test.ts`).

### Needed from the Platform agent

- Check each installation's project and key against the live project before activation
  (`docs/deployment/README.md`, "The project and its public key"): Stock refuses privileged keys and
  visible mismatches, but a publishable key or a custom domain does not say whose project it is.
- `isolationChecks` in `src/deploy/cli.ts` accepts HTTP 401 from `/rest/v1/roles` as proof that a foreign
  key was refused. On a local stack the project's own key gets 401 there too (`42501` instead of
  `PGRST301`), so that check cannot fail. Compare the code, with the own key as control.
- Give Stock a complete key. A synthetic value such as `synthetic-anon` no longer builds:
  `tests/app/keys.ts` makes keys of the right shape.

- Seed the Stock test fixture into a Stock-enabled target, or say which fixture it seeds; the
  read-only suites expect `tests/standalone/fixtures/test-data.sql`.
- Register `connected_apps.access` with the Access origin it serves (Stock's check compares it).
- Keep writing `config`, `container` and `system` in `owner.json`; Stock checks them when present.
- Stop its own app servers on 3201/3202 before Stock's runners use those ports, or give Stock
  other ports in the target file.

## Rhino

Rhino runs in compatibility mode (`docs/deployment/rhino.env.example`): no deployment object, the
0.9 cookies and host behaviour, the same labels. The Vercel settings must exist before the merge;
see the rollout in `docs/deployment/README.md`.

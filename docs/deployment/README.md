# Deploying Stock for an installation

One codebase, one app instance per installation (Phase 2B). An installation is one customer's
Supabase project with Access and, when the customer has it, Stock. Nothing in Stock chooses an
installation at run time: each build is configured with its own `NEXT_PUBLIC_*` settings, which
Next.js inlines at build time. No tenant tables, no customer switcher, no database chosen from a
request, no customer-specific source.

## Settings

| Setting | Required | Meaning |
| --- | --- | --- |
| `NEXT_PUBLIC_CUSTOMER_ID` | yes | The installation's ID: a lowercase slug, 3–40 characters (`customer-a`). Names the session cookies, so changing it signs everyone out. `rhino` only for Rhino. |
| `NEXT_PUBLIC_STOCK_URL` | yes | This app's canonical origin, and the one printed on labels: `https://host` (http only for `localhost` tests), no path, query or fragment. |
| `NEXT_PUBLIC_SITE_URL` | yes, except Rhino | Must equal `NEXT_PUBLIC_STOCK_URL` in the Stock app. |
| `NEXT_PUBLIC_ACCESS_URL` | yes, except Rhino | Access of the same installation. Must differ from Stock. Shown as "Ir a … Access" in the user menu. |
| `NEXT_PUBLIC_AUTH_COOKIE_MODE` | no | `host-only` (default), `shared` (needs `NEXT_PUBLIC_AUTH_COOKIE_DOMAIN`), or `rhino-legacy` (Rhino only). |
| `NEXT_PUBLIC_AUTH_COOKIE_DOMAIN` | with `shared` | A dedicated domain of this customer holding exactly its apps. Never a hosting suffix, a public website or a domain another customer uses. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | This installation's own project and its anon key. Never the service role key: only Access uses it. |
| `NEXT_PUBLIC_BRAND_PROFILE` | no | `rhino` for Rhino's names and pictures; unset gives the neutral defaults. |
| `NEXT_PUBLIC_BRAND_NAME`, `_ORGANIZATION` | no | Plain text, at most 60 characters. The app is called "`<name>` Stock", or "Stock" without one. |
| `NEXT_PUBLIC_BRAND_LOGO`, `_AUTH_BACKGROUND` | no | A path on this site or an `https` URL. |

Branding never decides access, cookies or labels. The product source (Rhino-compatible
`product_codes` or standalone products) is a database installation choice and never makes an
installation Rhino: only `NEXT_PUBLIC_CUSTOMER_ID=rhino` does.

`next.config.ts` validates every setting with the same code the app uses
(`src/app/lib/deployment/`, over `@rhino-automotive-glass/auth-ui/deployment`), so a missing or invalid
setting stops the build. There is no default installation and no fallback to production.

Examples, without secrets:

- `rhino.env.example`: Rhino's compatibility configuration (production today).
- `customer-a.env.example`: the local test profile A (Rhino-compatible products, own brand).
- `customer-b.env.example`: the local test profile B (standalone products, neutral brand).
- `hosted-customer.env.example`: a hosted customer, with the shared-cookie option explained.

`src/app/lib/deployment/examples.test.ts` checks that each example resolves.

## What each installation gets

| | Rhino (`rhino-legacy`) | Any other installation |
| --- | --- | --- |
| Session cookie | Supabase's default name, shared under `app.rhinoautoglass.mx` (unchanged) | `sb-<customer>-<site hash>-auth-token`, host-only; or `sb-<customer>-auth-token` on the shared domain |
| Hosts answered | any (0.9 behaviour) | only `NEXT_PUBLIC_SITE_URL`'s host; any other gets 400 "Esta dirección no corresponde a esta aplicación." |
| Sign-out | global (unchanged) | this browser only (`scope: 'local'`) |
| Labels print | `https://stock.app.rhinoautoglass.mx/p/<n>` (byte-identical to before) | `<NEXT_PUBLIC_STOCK_URL>/p/<n>` |
| Labels scanned | its own origin, which is the printed Rhino origin | its own origin only |
| Name, pictures | "Rhino Stock", box mark, windscreen background | the configured name or "Stock", neutral background |
| `rhino-stock.vercel.app` redirect | kept | none |

## Rollout for Rhino (before merging Phase 2B)

1. Install the published `@rhino-automotive-glass/auth-ui` release (`^0.10.1`; Phase 2B shipped with `^0.10.0`)
   with a clean `npm install`; the lockfile must resolve it from GitHub Packages, not a file path.
2. In Vercel, add the lines of `rhino.env.example` to Production and Preview (Preview with the
   Preview project's Supabase values). Without them the build fails with
   `NEXT_PUBLIC_CUSTOMER_ID: is required`: a safe failure, production keeps the previous deployment.
3. Deploy. Nothing changes for users: same cookies (nobody is signed out), same labels, same name.
4. Check: sign in on `https://stock.app.rhinoautoglass.mx`, open a printed label's `/p/<n>`, scan one
   label in and out on a phone, print one label and compare its QR text with an old one.

Moving Rhino to deployment mode (its own cookie names, host check) is a separate owner decision:
every user would sign in once more.

## Rollback

Redeploy the previous Vercel deployment (or revert the merge). The added settings can stay: the
previous code ignores them. No database change is part of Phase 2B.

## Local test instances

`tests/serve.sh` builds and serves any instance on this computer with explicit settings from
`tests/app/instance.ts` (never an application env file), into `.stock-test/<customer>-<port>/`, bound
to 127.0.0.1, refusing a busy port. See `docs/platform/phase-2b-handoff.md`.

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
| `NEXT_PUBLIC_SITE_URL` | yes, except Rhino | Must equal `NEXT_PUBLIC_STOCK_URL` in the Stock app. Rhino may also set `http://localhost:<port>`, only to run on this computer with a local project. |
| `NEXT_PUBLIC_ACCESS_URL` | yes, except Rhino | Access of the same installation. Must differ from Stock. Shown as "Ir a … Access" in the user menu. |
| `NEXT_PUBLIC_AUTH_COOKIE_MODE` | no | `host-only` (default), `shared` (needs `NEXT_PUBLIC_AUTH_COOKIE_DOMAIN`), or `rhino-legacy` (Rhino only). |
| `NEXT_PUBLIC_AUTH_COOKIE_DOMAIN` | with `shared` | A dedicated domain of this customer holding exactly its apps. Never a hosting suffix, a public website or a domain another customer uses. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | This installation's own project (its origin only) and its publishable or anon key. Never a secret or service role key: see below. |
| `NEXT_PUBLIC_BRAND_PROFILE` | no | `rhino` for Rhino's names and pictures; unset gives the neutral defaults. |
| `NEXT_PUBLIC_BRAND_NAME`, `_ORGANIZATION` | no | Plain text, at most 60 characters. The app is called "`<name>` Stock", or "Stock" without one. |
| `NEXT_PUBLIC_BRAND_LOGO`, `_AUTH_BACKGROUND` | no | A path on this site or an `https` URL. |

Branding never decides access, cookies or labels. The product source (Rhino-compatible
`product_codes` or standalone products) is a database installation choice and never makes an
installation Rhino: only `NEXT_PUBLIC_CUSTOMER_ID=rhino` does.

`next.config.ts` validates every setting with the same code the app uses
(`src/app/lib/deployment/`, over `@rhino-automotive-glass/auth-ui/deployment`), so a missing or invalid
setting stops the build. There is no default installation and no fallback to production.

## The project and its public key

Both values end up in the browser's JavaScript. `src/app/lib/deployment/project.ts` checks them in
`next.config.ts`, before anything is bundled, and again before any Supabase client is created. The
build stops, naming the variable and never its value, unless:

- the key is a publishable key (`sb_publishable_…`) or a complete legacy JWT whose role is `anon`. Secret
  keys (`sb_secret_…`), `service_role` or any other role, and empty, padded, cut or unknown values are
  refused. A secret or service role key in any other setting listed above is refused too;
- the URL is the project's origin: no path, query, fragment or credentials, and for `supabase.co` exactly
  `https://<20-character ref>.supabase.co`;
- app and project are both hosted or both on this computer;
- the project a legacy key names (`ref`) is the one in the URL. The Supabase CLI's local keys name none,
  so they are refused for a hosted project, and hosted keys are refused for a local one;
- neither the URL nor a legacy key names Rhino's shared project, except for `rhino`.

If a build ever succeeded with a privileged key in a public setting, treat the key as published: rotate it.

**What this cannot tell.** The claims are read without checking the signature, so they only catch
mistakes. A publishable key names no project, and a custom domain does not say which project is behind it.
Whoever deploys (the Platform) must check the binding against the live project, before activation:

1. Take the project ref from the installation's own record, never from the app's settings. Read that
   project's API keys and custom domain with the Supabase Management API or dashboard, and compare them
   with the values about to be built. For a customer, the ref must not be Rhino's.
2. With legacy JWT keys, ask the project itself: `GET <URL>/rest/v1/roles` with the key as both `apikey`
   and `Authorization: Bearer`. Compare the `code` in the answer, not the status: locally both its own key
   (`42501`, no permission) and a foreign one (`PGRST301`, signed by another project) answer 401. A
   publishable key cannot be told apart this way on a local stack, whose gateway ignores unknown keys;
   hosted projects were not tried.
3. After the build, check that its browser files hold this installation's URL and key and nobody else's.

A published key and URL that match each other but belong to the wrong customer pass every check in Stock;
only step 1 finds that.

Examples, without secrets:

- `rhino.env.example`: Rhino's compatibility configuration (production today).
- `customer-a.env.example`: the local test profile A (Rhino-compatible products, own brand).
- `customer-b.env.example`: the local test profile B (standalone products, neutral brand).
- `hosted-customer.env.example`: a hosted customer, with the shared-cookie option explained.

`src/app/lib/deployment/examples.test.ts` checks that each example resolves.

## Before people use it

[Activation readiness](activation-readiness.md): the order, the operator's check of identity, address, product source and
migrations, the clean-up of import reviews, and how to recover. Its section "Who will stop seeing the inventory" also applies to Rhino.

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

1. Install the published `@rhino-automotive-glass/auth-ui` release (`^0.10.2`; Phase 2B shipped with `^0.10.0`)
   with a clean `npm install`; the lockfile must resolve it from GitHub Packages, not a file path.
2. In Vercel, add the lines of `rhino.env.example` to Production and Preview (Preview with the
   Preview project's Supabase values). Without them the build fails with
   `NEXT_PUBLIC_CUSTOMER_ID: is required`: a safe failure, production keeps the previous deployment.
3. Deploy. Nothing changes for users: same cookies (nobody is signed out), same labels, same name.
4. Check: sign in on `https://stock.app.rhinoautoglass.mx`, open a printed label's `/p/<n>`, scan one
   label in and out on a phone, print one label and compare its QR text with an old one.

Before deploying the key check itself: Rhino's `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel (Production,
Preview and Development) must be the publishable or anon key of the project in `NEXT_PUBLIC_SUPABASE_URL`,
without spaces, and the URL a plain origin. Otherwise the build fails and production keeps the previous
deployment.

Moving Rhino to deployment mode (its own cookie names, host check) is a separate owner decision:
every user would sign in once more.

## Rollback

Redeploy the previous Vercel deployment (or revert the merge). The added settings can stay: the
previous code ignores them. Going back to a version before the key check brings back a build that
accepts any key: check the two Supabase settings by hand first. No database change is part of Phase 2B.

## Local test instances

`tests/serve.sh` builds and serves any instance on this computer with explicit settings from
`tests/app/instance.ts` (never an application env file), into `.stock-test/<customer>-<port>/`, bound
to 127.0.0.1, refusing a busy port. See `docs/platform/phase-2b-handoff.md`.

# Phase 2 dependencies (app per customer domain)

Phase 1B makes the database and the product search customer-independent. These app-level Rhino
dependencies remain, unchanged on purpose:

| Dependency | Where | Effect for a non-Rhino customer | Phase 2 work |
|---|---|---|---|
| QR address `https://stock.app.rhinoautoglass.mx/p/<id>` | `src/app/lib/pieces/labels.ts` (`PIECE_URL`) | Their labels would open Rhino's domain; the scanner accepts only that prefix | Configurable QR base URL per installation. **Rhino's must never change** (printed labels). The scanner must keep accepting each installation's own prefix |
| Shared auth cookie domain `*.app.rhinoautoglass.mx` | `@rhino-automotive-glass/auth-ui` `getAuthCookieOptions` (used in `src/app/lib/supabase/{client,server}.ts`) | On another domain the cookie is host-only (works, no single sign-on across apps) | Customer cookie domain configuration in auth-ui |
| Cookie name `sb-<host prefix>-auth-token` | Supabase SSR | Two installations on the same host (e.g. `localhost`) overwrite each other's cookie | One host per customer (normal in production). The isolation test runs one app at a time for this reason |
| Invitation / password links | Access + Supabase Auth settings | Must point at the customer's own Access/Stock domains | Auth settings per project (Access's Phase 1C/2 docs) |
| Redirect from `rhino-stock.vercel.app` | `next.config.ts` | Only for that host; inert elsewhere | Remove or make per-deployment |
| Branding ("Rhino Stock", auth background) | `src/app/**` | Shows Rhino's name | Out of 1B scope |
| Private npm package `@rhino-automotive-glass/auth-ui` (GitHub Packages, `NPM_TOKEN`) | `package.json`, `.npmrc` | Build needs Rhino's registry token | Distribution decision |

Evidence that only these remain: `grep -rn "rhinoautoglass\|https://" src` lists only `PIECE_URL`
and two comments about the cookie domain; the product search has no external URL.

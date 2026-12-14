
This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Authentication

Login, signup, password reset and the email-link callback (`/auth/callback`) come from
`@rhino-automotive-glass/auth-ui`, shared by every Rhino app; `src/proxy.ts` uses its
`createAuthProxy`. The package is on GitHub Packages, so installs need a token with
`read:packages` (see `.npmrc`):

```bash
export NPM_TOKEN=$(gh auth token)
npm install
```

Vercel needs `NPM_TOKEN` too. `.env.local` needs `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY`.

## Permissions

What a person can do comes from the `stock.*` permissions in Rhino Access: role grants plus per-user
overrides. `src/app/lib/auth/permissions.ts` reads them once per request; the API refuses what
is missing and the pages hide it. Row level security on `product_stock` checks the same permissions.

| Permission | Allows | Roles |
| --- | --- | --- |
| `create` | Register a row | super_admin, admin, editor |
| `adjust_inventory` | Change label, location or a count | super_admin, admin, editor, quality_assurance |
| `approve` | Confirm a row and see both counts | super_admin, admin, quality_assurance |
| `delete` | Delete a row | super_admin, admin |
| `print` (resource `labels`) | Print, reprint and cancel QR labels | super_admin, admin, editor |
| `scan` | Scan pieces in, between racks and out | super_admin, admin, editor |
| `manage` (resource `racks`) | Add, change and delete areas and racks | super_admin, admin |

Every role can view the list. Editing a confirmed row needs `approve` as well as `adjust_inventory`, so
editors cannot change it. The database also refuses any name in the `*_por` columns other than the
caller's own email. The SQL is in `supabase/migrations/`, applied in production by hand in the Supabase
SQL editor (never `supabase db push`); the header of each file says whether it is applied.

## QR labels

Every piece of glass that passes the spec check gets a label with its own number.

- `/etiquetas` prints labels, and lists those that were never scanned. `LABEL` in
  `src/app/lib/pieces/labels.ts` is the label size.
- `/escanear` puts pieces in a rack (Entrada) and takes them out when sold or broken (Salida).
- `/p/<number>` is the page a label's QR code opens, with the history of that piece. The address is
  printed on real labels, so it must keep working.

`stock_pieces` has one row per label and `stock_piece_events` its history. The app can only read them:
changes go through the `*_stock_*` database functions, which check the permission, lock the piece and
recognise a repeated request by its `scan_id`. That is what makes the duplicate alert reliable with
several phones at once. The design is in `docs/superpowers/specs/2026-12-12-qr-stock-labels-design.md`.

Racks are a list, grouped by area, managed in `/racks`. `stock_pieces.ubicacion` references the name of
the rack, so the database refuses any other name, gives its pieces the new one when a rack is renamed,
and keeps a rack that has pieces from being deleted. The design is in
`docs/superpowers/specs/2026-12-14-racks-and-areas-design.md`.

The QR reader (`public/zxing_reader.wasm`) is copied from `node_modules` before `dev` and `build`.

## Tests

```bash
npm test           # helpers, no setup
npm run test:db    # database rules and permissions
npm run test:api   # API routes
npm run test:e2e   # browser, with a recorded video as the camera
```

The last three use a local Supabase on its own ports (`tests/stack`), never production. They need Docker,
the Supabase CLI, `psql`, Chrome, and `rhino-product-code-description` checked out next to this repo: it
has the production schema. `(cd tests/stack && supabase stop)` stops it.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

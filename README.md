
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

What a person can do comes from the `stock.*.inventory` permissions in Rhino Access: role grants plus
per-user overrides. `src/app/lib/auth/permissions.ts` reads them once per request; the API refuses what
is missing and the pages hide it. Row level security on `product_stock` checks the same permissions.

| Permission | Allows | Roles |
| --- | --- | --- |
| `create` | Register a row | super_admin, admin, editor |
| `adjust_inventory` | Change label, location or a count | super_admin, admin, editor, quality_assurance |
| `approve` | Confirm a row and see both counts | super_admin, admin, quality_assurance |
| `delete` | Delete a row | super_admin, admin |

Every role can view the list. Editing a confirmed row needs `approve` as well as `adjust_inventory`, so
editors cannot change it. The database also refuses any name in the `*_por` columns other than the
caller's own email. The SQL is in `supabase/migrations/20261212*`, applied by hand in the
Supabase SQL editor (never `supabase db push`); each file says when to run it.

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

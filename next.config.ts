import type { NextConfig } from "next";
import { STOCK_ENV } from "./src/app/lib/deployment/env.ts";
import { RHINO_CUSTOMER_ID, resolveStockInstallation } from "./src/app/lib/deployment/installation.ts";
import { resolveBranding } from "./src/app/lib/deployment/branding.ts";

// The installation is fixed at build time. These calls fail `next build` and
// `next dev` when a setting is missing or invalid (the error names the
// variable, never its value), before any value is inlined into a bundle.
const installation = resolveStockInstallation(STOCK_ENV);
const brand = resolveBranding(STOCK_ENV);

// Exactly the https images the branding names.
const brandImages = [brand.logo, brand.authBackground]
  .filter((src): src is string => !!src && src.startsWith("https://"))
  .map((src) => new URL(src))
  .map((url) => ({ protocol: "https" as const, hostname: url.hostname, pathname: url.pathname }));

// A separate build directory, for running several instances of the app from
// one checkout (tests/serve.sh: one per installation and port), with its own
// tsconfig there, because Next.js adds the build directory's type paths to
// the tsconfig it uses. Unset: .next and tsconfig.json, as always.
const distDir = process.env.STOCK_DIST_DIR;
if (distDir !== undefined && !/^\.stock-test\/[a-z0-9-]+\/next$/.test(distDir)) {
  throw new Error("STOCK_DIST_DIR must be .stock-test/<instance>/next");
}

const nextConfig: NextConfig = {
  ...(distDir ? { distDir, typescript: { tsconfigPath: distDir.replace(/next$/, "tsconfig.json") } } : {}),
  // Rhino only: the old rhino-stock.vercel.app address sends every page to
  // the same path on stock.app.rhinoautoglass.mx, in the shared zone where
  // one sign-in covers every Rhino app. /api/* stays served here: a CORS
  // preflight cannot follow a redirect. Temporary (307), so browsers don't
  // cache it for good. Other installations answer only on their own origin.
  async redirects() {
    if (installation.customerId !== RHINO_CUSTOMER_ID) return [];
    return [
      {
        source: "/:path((?!api/).*)",
        has: [{ type: "host", value: "rhino-stock\\.vercel\\.app" }],
        destination: "https://stock.app.rhinoautoglass.mx/:path*",
        permanent: false,
      },
    ];
  },
  experimental: {
    // What the proxy may hold of a body: 10 MB unless said. The largest one is
    // a file of products (2 MB, src/app/lib/products/import/limits.ts); what is
    // over this arrives cut, still too big, and is refused there.
    proxyClientMaxBodySize: 3_000_000,
  },
  images: {
    qualities: [75, 90],
    remotePatterns: brandImages,
  },
};

export default nextConfig;

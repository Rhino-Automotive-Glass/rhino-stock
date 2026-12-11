import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The old rhino-stock.vercel.app address sends every page to the same path on
  // stock.app.rhinoautoglass.mx, in the shared zone where one sign-in
  // covers every Rhino app. /api/* stays served here: a CORS preflight cannot
  // follow a redirect. Temporary (307), so browsers don't cache it for good.
  async redirects() {
    return [
      {
        source: "/:path((?!api/).*)",
        has: [{ type: "host", value: "rhino-stock\\.vercel\\.app" }],
        destination: "https://stock.app.rhinoautoglass.mx/:path*",
        permanent: false,
      },
    ];
  },
  images: {
    qualities: [75, 90],
  },
};

export default nextConfig;

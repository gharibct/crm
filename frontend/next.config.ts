import path from "node:path";
import type { NextConfig } from "next";

// Server-only (not NEXT_PUBLIC_): read by the Next.js server when proxying,
// never shipped to the browser. The browser always talks to /api/v1/* on its own
// origin, which keeps the session cookie same-origin in every environment (no
// CORS, no HTTPS needed locally) and is why the Entra redirect URI points at the
// frontend origin.
const API_PROXY_TARGET = process.env.API_PROXY_TARGET ?? "http://localhost:8100";

const nextConfig: NextConfig = {
  // Pin the roots to this folder. Auto-detection walks up for a lockfile and, on
  // Windows hosts where the folder is reachable under two casings, duplicates
  // singleton modules and breaks prerendering ("Expected workStore to be
  // initialized").
  outputFileTracingRoot: __dirname,
  turbopack: {
    root: path.join(__dirname),
  },
  // Cheap insurance against a transient static-generation worker failure.
  experimental: {
    staticGenerationRetryCount: 2,
    // The /api/v1 proxy gives up after 30s by default. The first Sales Insights load (before the API has cached the
    // deals) can come close to that on live volumes.
    proxyTimeout: 120_000,
  },
  // The dashboards moved into Sales Analysis / Revenue Analysis (decision 2026-12-11); old links and bookmarks land on
  // the Sales variant with their filters (the query string is passed through).
  async redirects() {
    return [
      { source: "/dashboards/pipeline", destination: "/sales/pipeline", permanent: false },
      { source: "/dashboards/performance", destination: "/sales/performance", permanent: false },
      { source: "/dashboards/funnel-matrix", destination: "/sales/funnel-matrix", permanent: false },
      // Achievement was renamed Performance (decision 2026-12-11).
      { source: "/sales/achievement", destination: "/sales/performance", permanent: false },
      { source: "/revenue/achievement", destination: "/revenue/performance", permanent: false },
    ];
  },
  // The Claude consent page must not be framed: another site could trick a signed-in user into pressing Allow.
  async headers() {
    return [
      {
        source: "/oauth/consent",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${API_PROXY_TARGET}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;

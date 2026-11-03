import path from "node:path";
import type { NextConfig } from "next";

// Server-only (not NEXT_PUBLIC_): read by the Next.js server when proxying,
// never shipped to the browser. The browser always talks to /api/v1/* on its own
// origin, which keeps the session cookie same-origin in every environment (no
// CORS, no HTTPS needed locally) and is why the Entra redirect URI points at the
// frontend origin.
const API_PROXY_TARGET = process.env.API_PROXY_TARGET ?? "http://localhost:8000";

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

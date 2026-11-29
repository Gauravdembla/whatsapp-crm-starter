import type { NextConfig } from "next";
import { join } from "node:path";

const apiInternalUrl = (process.env.API_INTERNAL_URL ?? "http://localhost:3011").replace(/\/$/, "");

/**
 * All API traffic is proxied same-origin under `/v1/*` so the httpOnly refresh
 * cookie (scoped by the API to path `/v1/auth`) is sent by the browser as-is.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  /** Self-contained server bundle for the Docker image. */
  output: "standalone",
  outputFileTracingRoot: join(import.meta.dirname, "../.."),
  transpilePackages: ["@aoe/shared"],
  /** Workspace packages use NodeNext `./x.js` specifiers for `.ts` sources. */
  webpack: (config) => {
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] };
    return config;
  },
  turbopack: { resolveExtensions: [".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"] },
  async rewrites() {
    return [{ source: "/v1/:path*", destination: `${apiInternalUrl}/v1/:path*` }];
  },
};

export default nextConfig;

import path from "node:path";

import type { NextConfig } from "next";

// Next only reads .env files in apps/web; the repo keeps one .env at the root. Values
// already set (e.g. Docker build args) win. Only NEXT_PUBLIC_* values reach the browser.
try {
  process.loadEnvFile(path.resolve(process.cwd(), "../../.env"));
} catch {
  // No root .env: use the environment as is.
}

const config: NextConfig = {
  output: "standalone",
  // Trace files from the monorepo root so the standalone build includes hoisted dependencies.
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  reactStrictMode: true,
  poweredByHeader: false,
};

export default config;

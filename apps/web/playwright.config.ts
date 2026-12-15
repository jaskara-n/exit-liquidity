import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke test: home → token sheet → sell confirm, at phone width, by keyboard,
 * with screen-reader basics. The API is mocked in the test (page.route), so no
 * API, database, CoinGecko key or wallet is needed — only the web app.
 *
 *   npx playwright install chromium     # once; or PLAYWRIGHT_CHANNEL=chrome to use installed Chrome
 *   npm run test:e2e -w @exit-liquidity/web
 *
 * Set PLAYWRIGHT_BASE_URL to test an already running app instead of starting `next dev`.
 */
const PORT = 3100;
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${PORT}`;
const channel = process.env.PLAYWRIGHT_CHANNEL;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
    ...(channel ? { channel } : {}),
  },
  projects: [
    // Phone width (412 px, touch). Chromium-based so `channel: chrome` works too.
    { name: "phone", use: { ...devices["Pixel 7"], ...(channel ? { channel } : {}) } },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: `npx next dev --port ${PORT}`,
        url: baseURL,
        timeout: 240_000,
        reuseExistingServer: !process.env.CI,
        env: {
          // The test mocks every call to this origin.
          NEXT_PUBLIC_API_URL: "http://api.e2e.test",
          NEXT_PUBLIC_SOLANA_NETWORK: "mainnet-beta",
          NEXT_PUBLIC_SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com",
          NEXT_PUBLIC_EXIT_GUARD_NETWORK: "devnet",
          NEXT_PUBLIC_EXIT_GUARD_RPC_URL: "https://api.devnet.solana.com",
        },
      },
});

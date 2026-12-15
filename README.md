# Exit Liquidity

**Live app:** _not deployed yet — add the link here once it is (`https://…`)_

A token's shown value is what the price times your balance says. What you would actually get if you sold it now is often much less, because a pool only holds so much liquidity. Exit Liquidity takes any Solana wallet — paste an address, no sign-up, no connecting — and shows both numbers for every token, then helps you exit, check a token before buying it, and hold with fewer surprises.

All market numbers come from the CoinGecko API (on-chain/GeckoTerminal data). Manual sales are real mainnet swaps that you sign in your own wallet.

> **Auto exit uses an unaudited on-chain program** (`exit-guard`). The app shows that notice before a wallet's first plan, and every auto exit screen says "Guard live on devnet, mainnet launch pending". Read [What's proven where](#whats-proven-where) before relying on it.

## Features by screen

Three tabs — **Wallet**, **Alerts**, **Explore** — plus settings behind the gear icon.

- **Wallet (`/`)**: paste any wallet (or use the connected one). A large "$X shown, $Y if you sold" hero with the difference, per-token rows (shown → if sold), tokens CoinGecko doesn't track in one summary line, then risk score, real profit/loss and value over time.
  - **Token sheet**: tapping a token opens a bottom sheet listing each way out (split across pools, sell over time) in dollars next to dumping it all now. These are choices, not orders. One tap goes to sell confirm or to auto exit.
  - **Sell confirm (`/exit/[mint]`)**: Jupiter's live quote is the confirmed amount, with a warning when it is more than 5% below CoinGecko's estimate. Solana network, priority and swap costs are listed, and you approve in your own wallet on mainnet. **This is the only place the app asks you to connect a wallet.**
  - **Auto exit** (on the same page, and **Plans** at `/plans`): lowest price per part, end date, plan size limit, permission to sell, cancel any time and one-tap permission removal. The lowest price is enforced on-chain.
  - **Report card (`/report`)**: what each past sale returned against CoinGecko's market price at that moment (slippage cost), and selling habits.
  - **Clean up (`/cleanup`)**: burn dead tokens and close empty token accounts to get the rent back.
- **Alerts (`/alerts`)**: web push alerts (installable PWA) while you hold a token. Needs VAPID keys, otherwise off.
- **Explore (`/explore`)**: any wallet read-only, with an animated share card ("$4,200 shown → $2,950 if you sold", from the wallet's real values, shareable or saved as a PNG with "Data by CoinGecko API"). Also "worst exits right now" across CoinGecko's trending Solana tokens, and backtests of exits during a token's past dumps. **Before buying (`/check`)**: is it the real token, round-trip loss, a safe size, and a health card.
- **Settings (`/account`)**: wallet session, token lookup and watchlist.

## Screenshots

<!-- Capture at phone width (390×844) from a running stack with a real COINGECKO_API_KEY, save to docs/screenshots/. -->

| Wallet home                     | Token sheet                          | Sell confirm                          | Explore share card                  |
| ------------------------------- | ------------------------------------ | ------------------------------------- | ----------------------------------- |
| _`docs/screenshots/wallet.png`_ | _`docs/screenshots/token-sheet.png`_ | _`docs/screenshots/sell-confirm.png`_ | _`docs/screenshots/share-card.png`_ |

No screenshots are committed yet: they should show real data from a running stack, not mock-ups.

## Quick start with Docker (one command)

Needs Docker with Compose v2.

```sh
cp .env.example .env
# Fill in COINGECKO_API_KEY and SESSION_SECRET (openssl rand -hex 32, at least 32 characters).
docker compose up --build
```

Then open http://localhost:3000. Compose refuses to start if `COINGECKO_API_KEY`, `SESSION_SECRET`, `SOLANA_NETWORK`, `SOLANA_RPC_URL` or their `NEXT_PUBLIC_` twins are empty; `.env.example` already fills the Solana ones for mainnet.

| Service  | URL / port                   | What it is                                                                     |
| -------- | ---------------------------- | ------------------------------------------------------------------------------ |
| web      | http://localhost:3000        | Next.js app (starts after the API is healthy)                                  |
| api      | http://localhost:4000/health | Fastify API                                                                    |
| worker   | none                         | BullMQ worker: price snapshots, holding alerts and pushes, auto exit sales     |
| migrate  | none                         | One-off job. Runs database migrations automatically before `api` and `worker`. |
| postgres | 127.0.0.1:54320              | Postgres 17                                                                    |
| redis    | 127.0.0.1:63790              | Redis 8 (cache and BullMQ queues)                                              |

Migrations run on every `docker compose up`. `NEXT_PUBLIC_*` values are baked into the web image at build time, so rebuild (`--build`) after changing them. Auto exit and push alerts stay off until their keys are set.

## Development without Docker for the apps

Needs Node 24 or newer.

```sh
cp .env.example .env
npm install
docker compose up -d postgres redis   # or your own Postgres 17 and Redis, then adjust DATABASE_URL / REDIS_URL
npm run db:migrate
npm run dev:api      # http://localhost:4000
npm run dev:worker
npm run dev:web      # http://localhost:3000
```

The API and worker read `.env` from the repo root. They and the shared packages are plain TypeScript that Node runs directly (type stripping), so there is no build step: relative imports use the `.ts` extension, and only erasable syntax is allowed.

Changing the schema: edit `packages/db/src/schema.ts`, run `npm run db:generate`, and commit the new file in `packages/db/migrations/`.

## Environment variables

Copy [`.env.example`](.env.example) to `.env` (git-ignored). Never commit real keys. Only `NEXT_PUBLIC_*` values reach the browser, and they are inlined at build time, so never put a secret in one. **The CoinGecko key is server-side only**: the browser calls our API and the API calls CoinGecko.

Two clusters are configured separately: the **app** cluster (wallets, values, manual sales: mainnet) and the **guard** cluster (where the `exit-guard` program and auto exit plans live: devnet until a mainnet deploy). No code picks a cluster; these values do.

| Variable                                                                                                | Used by              | Required                                                            | Notes                                                                                                                       |
| ------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `COINGECKO_API_KEY`                                                                                     | api, worker          | yes                                                                 | Server only.                                                                                                                |
| `COINGECKO_API_PLAN`                                                                                    | api, worker          | no (`pro`)                                                          | `pro` for paid plans, `demo` for the free Demo plan.                                                                        |
| `SOLANA_NETWORK`                                                                                        | api, worker          | yes                                                                 | `mainnet-beta`, `devnet`, `testnet` or `localnet`. Labels sign-in messages and Explorer links.                              |
| `SOLANA_RPC_URL`                                                                                        | api, worker          | yes                                                                 | RPC for that cluster. Any provider; the public endpoint is rate-limited.                                                    |
| `NEXT_PUBLIC_SOLANA_NETWORK`                                                                            | web (build)          | yes                                                                 | Same cluster, for the browser.                                                                                              |
| `NEXT_PUBLIC_SOLANA_RPC_URL`                                                                            | web (build)          | yes with compose (outside it, defaults to the cluster's public RPC) | Browser wallet adapter RPC. Public: never a keyed URL.                                                                      |
| `JUPITER_API_URL`                                                                                       | api, worker          | no                                                                  | Defaults to the keyless `https://lite-api.jup.ag/swap/v1`.                                                                  |
| `JUPITER_API_KEY`                                                                                       | api, worker          | no                                                                  | Only with `https://api.jup.ag/swap/v1`.                                                                                     |
| `EXECUTOR_PUBLIC_KEY`                                                                                   | api                  | auto exit                                                           | Address of the executor key. Auto exit is off when empty.                                                                   |
| `EXECUTOR_SECRET_KEY`                                                                                   | worker               | auto exit                                                           | Executor secret, JSON array of 64 numbers. Worker only. Signs part sales and pays their fees.                               |
| `EXIT_GUARD_NETWORK`                                                                                    | api, worker          | when a program id is set                                            | Guard cluster (`devnet` now). Plans whose guard cluster differs from the app's skip the CoinGecko liquidity check.          |
| `EXIT_GUARD_RPC_URL`                                                                                    | api, worker          | no (`SOLANA_RPC_URL`)                                               | RPC for the guard cluster.                                                                                                  |
| `EXIT_GUARD_PROGRAM_ID`                                                                                 | api, worker          | auto exit                                                           | Program address on the guard cluster. Empty turns auto exit off; the API refuses plans if the program isn't deployed there. |
| `EXIT_GUARD_OUTPUT_MINT`                                                                                | api, worker          | no (mainnet USDC)                                                   | What parts are sold into. On devnet: the test USDC of the devnet pool.                                                      |
| `EXIT_GUARD_SWAP`                                                                                       | worker               | no (`jupiter`)                                                      | `jupiter` on mainnet; `orca` for the Orca Whirlpool pool on devnet (Jupiter doesn't serve devnet).                          |
| `NEXT_PUBLIC_EXIT_GUARD_NETWORK`, `NEXT_PUBLIC_EXIT_GUARD_RPC_URL`, `NEXT_PUBLIC_EXIT_GUARD_PROGRAM_ID` | web (build)          | with auto exit                                                      | Browser twins: sending plan transactions to the guard cluster and its Explorer links.                                       |
| `VAPID_PUBLIC_KEY`                                                                                      | api, worker          | push alerts                                                         | `npx web-push generate-vapid-keys`.                                                                                         |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                                                                    | worker               | push alerts                                                         | Private key worker only. Subject like `mailto:you@example.com`.                                                             |
| `SESSION_SECRET`                                                                                        | api                  | yes                                                                 | At least 32 characters. Signs the session cookie.                                                                           |
| `WEB_ORIGIN`                                                                                            | api                  | yes (compose default)                                               | Allowed browser origin (CORS and cookies).                                                                                  |
| `NEXT_PUBLIC_API_URL`                                                                                   | web (build)          | no (`http://localhost:4000`)                                        | Where the browser finds the API.                                                                                            |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`                                                     | compose              | no                                                                  | Default `exit_liquidity`.                                                                                                   |
| `DATABASE_URL`                                                                                          | api, worker, migrate | yes                                                                 | Set by compose for containers. In `.env` it points at the published Postgres port for `npm run dev:*`.                      |
| `REDIS_URL`                                                                                             | api, worker          | yes                                                                 | Same as above.                                                                                                              |

Not in `.env.example` (worker, optional): `SNAPSHOT_INTERVAL_MINUTES` (5), `AUTO_WATCH_INTERVAL_MINUTES` (5), `HOLDING_WATCH_INTERVAL_MINUTES` (15). API: `NODE_ENV`, `HOST`, `PORT` (4000).

## How the CoinGecko API is used

The client is `packages/coingecko/src/client.ts`. The key is sent as a header, never in URLs, and error messages carry only the path and status. All endpoints are on the Solana network. Responses are cached in Redis by the API.

| Endpoint                                                              | Used for                                                                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `/onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Price and pools for the wallet hero and rows, exit options, clean-up, report card, Explore and the holding-alerts worker (cache 45 s) |
| `/onchain/networks/solana/tokens/{address}`                           | Single-token lookups (`GET /tokens/:address`, watchlist)                                                                              |
| `/onchain/simple/networks/solana/token_price/{addresses}`             | The worker's price snapshots for watched tokens                                                                                       |
| `/onchain/networks/solana/tokens/{address}/pools`                     | Every pool of a token: splitting an exit across pools; auto exit liquidity checks in the worker                                       |
| `/onchain/networks/solana/pools/{pool}/trades`                        | Whale-sell alerts (worker)                                                                                                            |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}`             | Report card (market price at the moment of each sale) and Explore backtests                                                           |
| `/onchain/networks/solana/tokens/{address}/info`                      | Health card on Before buying and the risk score (10 min cache)                                                                        |
| `/onchain/networks/solana/tokens/{address}/top_holders`               | The exit line ("you are #14 in line", 10 min cache)                                                                                   |
| `/onchain/wallets/{address}/pnl`                                      | Real profit/loss (10 min cache)                                                                                                       |
| `/onchain/search/pools`, `/search`, `/coins/{id}`                     | Token search and "is this the real token" on Before buying                                                                            |
| `/onchain/networks/solana/trending_pools`                             | Explore: "worst exits right now" (5 min cache)                                                                                        |

How the numbers are made: "if you sold" walks each pool's liquidity (constant-product estimate across the token's top pools), so it is an estimate; sell confirm then replaces it with Jupiter's live quote and warns when the two differ by more than 5%. Tokens CoinGecko does not track are counted in one line instead of guessed.

**Data by CoinGecko API.** Market data is provided by [CoinGecko API](https://www.coingecko.com/en/api), credited on every screen and share image that shows it.

## How Solana is used

- **Reading any wallet:** `getTokenAccountsByOwner`, `getBalance`, `getTokenSupply`, `getMultipleAccountsInfo` on the app cluster. No connection needed.
- **Wallet:** Solana Wallet Adapter with Wallet Standard discovery (Phantom, Solflare, Backpack and others). Asked for only when you approve a sale, clean-up or plan.
- **Sign-In With Solana:** `POST /auth/nonce` issues a single-use message naming the cluster, the wallet signs it, `POST /auth/verify` checks the ed25519 signature and sets an httpOnly session cookie (7 days). No transaction.
- **User-signed transactions:** the API builds an unsigned transaction (`POST /sell/prepare`, `POST /cleanup/prepare`, plan creation), the wallet signs it in the browser, and the signed bytes go back through `POST /tx/send` (`network: "app"` or `"guard"`); `GET /tx/:signature` reports status. The server never holds a user's key.
- **Jupiter:** `/quote` and `/swap` for manual sales, `/swap-instructions` for auto exit parts on mainnet.
- **Clean up:** `burnChecked` and `closeAccount`, up to 8 accounts per transaction; about 0.002 SOL rent back per account.
- **Auto exit and `exit-guard`** (`anchor/programs/exit-guard`, client in `packages/exit-guard`):
  - Instructions: `create_plan`, `cancel_plan`, `execute_part`, `finish_part`. The plan PDA (`["plan", owner, mint]`) is made the SPL delegate for up to the plan size in the one transaction the wallet signs.
  - A part sale is one transaction: `execute_part` moves the part to the executor, a swap pays the output straight to the wallet's own account, and `finish_part` requires that balance to have grown by at least `min_out`, else `BelowLowestPrice` (6011) rolls everything back. The floor is enforced on-chain, not by our server.
  - The swap is pluggable in the worker (`apps/worker/src/jobs/swap.ts`): Jupiter on mainnet, an Orca Whirlpool pool on devnet.
  - The wallet can stop at any time: `cancel_plan` closes the plan; SPL `revoke` removes the permission in one tap.
  - The worker (`apps/worker`) sells due parts from a BullMQ queue, signing with the executor key. **The program is not audited.**

## What's proven where

| What                                                                     | Where it's proven                                      | Evidence                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The guard program builds and its logic holds                             | Host unit tests, local validator                       | `cargo test` (8/8), `npm run test:chain` (8/8): a part 1 base unit below the floor is rejected with 6011 and no tokens move                                                                                                                                                                        |
| A real plan, end to end, through the app's own API and worker            | Local validator with Orca's real devnet program cloned | [`anchor/proof/localnet.json`](anchor/proof/localnet.json): plan created → part 0 sold through an Orca pool (49.26 tUSDC, floor 40) → part 1 rejected on chain (`BelowLowestPrice`) → one-tap permission removal (delegate `null`) → cancel (plan closed) → guard pointed at mainnet refused (503) |
| **Devnet: the guard, plans, cancel and the permission flow**             | Devnet                                                 | `bash anchor/scripts/devnet-deploy.sh <funded key>` runs the same proof on devnet and writes `anchor/proof/devnet.json` with Solana Explorer links. **Not run yet:** the devnet RPC faucet is closed, so the deployer needs ~2.5 SOL from https://faucet.solana.com first.                         |
| Mainnet users can't create a plan                                        | Local proof + API test                                 | The API checks the program account on the guard cluster and refuses plans (503) when it isn't deployed there                                                                                                                                                                                       |
| Manual sell on mainnet (Jupiter quote, wallet approval)                  | Mainnet                                                | Needs a real $2–5 sale from a real wallet; not done in this repo                                                                                                                                                                                                                                   |
| **Still needs mainnet:** the Jupiter swap _inside_ the guard transaction | —                                                      | Jupiter doesn't serve devnet, so devnet uses Orca. The guard's balance check is swap-agnostic, but Jupiter's route size and lookup tables inside `execute_part`/`finish_part` must be checked on mainnet.                                                                                          |
| **Still needs mainnet:** the 30% liquidity pause                         | —                                                      | It compares CoinGecko pool liquidity with the plan's baseline; CoinGecko has no devnet pools, so devnet plans run with no baseline and never pause. Unit-tested in the worker, not on a live chain.                                                                                                |

## Deploy checklist

**Services** (all five are in `docker-compose.yml`; any host that runs containers works):

- [ ] **Postgres 17** — managed or the compose service; persistent volume; backups on. Set `DATABASE_URL` (and `POSTGRES_*` if using compose's).
- [ ] **Redis 8** — persistent (AOF) because BullMQ queues live there. Set `REDIS_URL`.
- [ ] **migrate** — runs once per deploy before api and worker (compose does this).
- [ ] **API** (`Dockerfile` target `api`) — public HTTPS URL; health check `GET /health`.
- [ ] **Worker** (target `worker`) — one instance (it schedules repeat jobs); no public port.
- [ ] **Web** (target `web`) — public HTTPS URL; rebuild whenever a `NEXT_PUBLIC_*` value changes.

**Every variable in `.env.example`:**

- [ ] `COINGECKO_API_KEY` — server secret (api, worker).
- [ ] `COINGECKO_API_PLAN` — `pro` or `demo`, matching the key.
- [ ] `SOLANA_NETWORK` — `mainnet-beta` for production.
- [ ] `SOLANA_RPC_URL` — a paid mainnet RPC (secret if keyed).
- [ ] `NEXT_PUBLIC_SOLANA_NETWORK` — same as `SOLANA_NETWORK`.
- [ ] `NEXT_PUBLIC_SOLANA_RPC_URL` — a public, unkeyed RPC (or a domain-locked key).
- [ ] `JUPITER_API_URL` — lite host, or `https://api.jup.ag/swap/v1` with a key.
- [ ] `JUPITER_API_KEY` — only with the keyed host.
- [ ] `EXECUTOR_PUBLIC_KEY` — executor address (api); leave empty to keep auto exit off.
- [ ] `EXECUTOR_SECRET_KEY` — executor secret (worker only), funded with SOL on the guard cluster.
- [ ] `EXIT_GUARD_NETWORK` — `devnet` until the mainnet launch.
- [ ] `EXIT_GUARD_RPC_URL` — RPC for that cluster.
- [ ] `EXIT_GUARD_PROGRAM_ID` — printed by `anchor/scripts/devnet-deploy.sh` (or the mainnet deploy).
- [ ] `EXIT_GUARD_OUTPUT_MINT` — devnet test USDC from the deploy script; empty (USDC) on mainnet.
- [ ] `EXIT_GUARD_SWAP` — `orca` on devnet, `jupiter` on mainnet.
- [ ] `NEXT_PUBLIC_EXIT_GUARD_NETWORK`, `NEXT_PUBLIC_EXIT_GUARD_RPC_URL`, `NEXT_PUBLIC_EXIT_GUARD_PROGRAM_ID` — same values as above.
- [ ] `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — for push alerts, or leave empty.
- [ ] `SESSION_SECRET` — 32+ random characters, secret.
- [ ] `WEB_ORIGIN` — the web app's public origin (exact, with `https://`).
- [ ] `NEXT_PUBLIC_API_URL` — the API's public URL.
- [ ] `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` — only if running compose's Postgres; strong password.
- [ ] `DATABASE_URL`, `REDIS_URL` — point at the production Postgres and Redis.

**Before going live:**

- [ ] Fill in the live link at the top of this README.
- [ ] Run the devnet proof (`anchor/scripts/devnet-deploy.sh`) and commit `anchor/proof/devnet.json`.
- [ ] Do one real $2–5 manual sale on mainnet and check it on Solana Explorer.
- [ ] Run the smoke test against the deployed web app: `PLAYWRIGHT_BASE_URL=https://… npm run test:e2e -w @exit-liquidity/web`.
- [ ] Add the screenshots above.

## Testing

```sh
npm test            # all workspaces (node --test)
npm run typecheck   # all workspaces (tsc)
npm run format:check
```

Browser smoke test (home → token sheet → sell confirm at phone width, keyboard only, screen-reader basics; the API is mocked, so only the web app runs):

```sh
npx playwright install chromium          # once (or set PLAYWRIGHT_CHANNEL=chrome)
npm run test:e2e -w @exit-liquidity/web
```

Anchor program and the end-to-end guard proof: see [`anchor/README.md`](anchor/README.md).

```sh
cd anchor
cargo test -p exit-guard --lib   # host unit tests
anchor build
```

## Project layout

```
apps/
  web/        Next.js App Router frontend (PWA, Tailwind + shadcn/ui, Framer Motion). Talks only to the API.
  api/        Fastify API: wallet sign-in, CoinGecko proxy and cache, transaction building, plans.
  worker/     BullMQ worker: price snapshots, alerts and web push, auto exit sales (Jupiter or Orca swap).
packages/
  coingecko/  Server-only CoinGecko client.
  db/         Drizzle schema, SQL migrations, Postgres client.
  jobs/       Queue names, job payloads, Redis connection.
  jupiter/    Jupiter quote and swap client.
  market/     Shared valuation and exit math.
  solana/     RPC helpers, balances, cluster names and Explorer links.
  exit-guard/ TypeScript client for the on-chain program, plus the local-validator test.
anchor/       Anchor workspace with the exit-guard program (not audited), deploy script and proofs.
Dockerfile, docker-compose.yml   One-command setup (targets: migrate, api, worker, web).
```

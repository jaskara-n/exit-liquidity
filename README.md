# Exit Liquidity

Live link: not deployed yet

A token's shown value is what the price times your balance says. What you would actually get if you sold it now is often much less, because a pool only holds so much liquidity. Exit Liquidity connects to a Solana wallet (no sign-up) and shows both numbers for every token, then helps you exit, check a token before buying it, and hold with fewer surprises.

All market numbers come from the CoinGecko API (on-chain/GeckoTerminal data). Sales are real mainnet swaps that you sign in your own wallet.

> **Auto mode uses an unaudited on-chain program** (`exit-guard`). The app shows that notice before a wallet's first plan. Read [How Solana is used](#how-solana-is-used) before using it with real funds. No mainnet sale or program deployment has been done as part of this README.

## Features by screen

- **Value (`/`)**: connect a wallet and see each token's shown value next to "if you sold now", computed from CoinGecko pool liquidity. Includes a risk score, real profit/loss, an exit line and value over time for the holdings, plus price-impact data per token.
- **Exit (`/exit`, `/exit/[mint]`)**: exit options for one token: split the sale across pools, or sell over time. Live quotes come from Jupiter. You sign each sale in your wallet. The same page holds **auto mode**: approve a plan once and a worker sells the parts for you, but never below the lowest price per part you set, which is enforced on-chain (see below).
- **Plans (`/plans`)**: your auto-mode plans and permissions; cancel a plan or revoke permission.
- **Report (`/report`)**: your trading report card, from your own last 100 transactions on Solana: what each sale returned against CoinGecko's market price at that moment (slippage cost), and selling habits (all at once or in parts, after a drop, by hour).
- **Before buying (`/check`)**: search a token and get checks before you buy: is it the real token, round-trip loss (buy then sell), a safe size, and a health card.
- **Alerts (`/alerts`)**: web push alerts (installable PWA) while you hold a token. Needs VAPID keys, otherwise off.
- **Clean up (`/cleanup`)**: burn dead tokens and close empty token accounts to get the rent deposit back.
- **Account (`/account`)**: wallet session and settings.
- **Explore (`/explore`)**: look up any wallet (real value, risk, profit/loss and report card, read-only), share cards (a PNG of the real numbers with the CoinGecko attribution), "worst exits right now" (what selling $1,000 or $10,000 returns in CoinGecko's trending Solana tokens, `GET /explore/worst-exits`), and backtests of exits during a token's past dumps from real hourly prices (`GET /explore/backtests/:mint`; CoinGecko has no liquidity history, so price impact is left out and the page says so).

## Screenshots

Not included yet: the sandbox this was built in blocked headless Chrome, and screenshots should show real data from a running stack (API key, RPC), not mock-ups. To make them, run the Docker setup below with a real `COINGECKO_API_KEY`, open http://localhost:3000 at a phone width (390×844), and capture Value (`/`) with a connected wallet, an exit page (`/exit/<mint>`), Report (`/report`) and Explore (`/explore`) into `docs/screenshots/`.

## Quick start with Docker

Needs Docker with Compose v2.

```sh
cp .env.example .env
# Fill in COINGECKO_API_KEY and SESSION_SECRET (openssl rand -hex 32, at least 32 characters).
docker compose up --build
```

Compose refuses to start if either of those two is empty. Everything else has working defaults.

| Service  | URL / port                   | What it is                                                                     |
| -------- | ---------------------------- | ------------------------------------------------------------------------------ |
| web      | http://localhost:3000        | Next.js app (starts after the API is healthy)                                  |
| api      | http://localhost:4000/health | Fastify API                                                                    |
| worker   | none                         | BullMQ worker: price snapshots, holding alerts and pushes, auto-mode sales     |
| migrate  | none                         | One-off job. Runs database migrations automatically before `api` and `worker`. |
| postgres | 127.0.0.1:54320              | Postgres 17                                                                    |
| redis    | 127.0.0.1:63790              | Redis 8 (cache and BullMQ queues)                                              |

Migrations run on every `docker compose up`; there is no manual step. `NEXT_PUBLIC_*` values are baked into the web image at build time, so rebuild (`--build`) after changing them. Auto mode and push alerts stay off until their keys are set (see below).

`docker compose config -q` passes with this repo's `docker-compose.yml` when the two required variables are set. `docker compose up` itself was not run while writing this README.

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

The API and worker dev scripts read `.env` from the repo root (`node --env-file-if-exists`). The API, worker and shared packages are plain TypeScript that Node runs directly (type stripping), so there is no build step. Rules for that: relative imports use the `.ts` extension, and only erasable syntax is allowed (no `enum`, no constructor parameter properties).

Changing the schema: edit `packages/db/src/schema.ts`, run `npm run db:generate`, and commit the new file in `packages/db/migrations/`.

## Environment variables

Copy [`.env.example`](.env.example) to `.env` (git-ignored). Never commit real keys. Only `NEXT_PUBLIC_*` values reach the browser, and they are inlined at build time, so never put a secret in one.

**The CoinGecko key is server-side only.** It is passed to the `api` and `worker` containers only. The web container and the browser bundle never receive it; the browser calls our API and the API calls CoinGecko.

| Variable                                                        | Used by              | Required                     | Notes                                                                                                  |
| --------------------------------------------------------------- | -------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `COINGECKO_API_KEY`                                             | api, worker          | yes                          | Server only.                                                                                           |
| `COINGECKO_API_PLAN`                                            | api, worker          | no (`pro`)                   | `pro` for paid plans, `demo` for the free Demo plan.                                                   |
| `SESSION_SECRET`                                                | api                  | yes                          | At least 32 characters. Signs the session cookie.                                                      |
| `SOLANA_RPC_URL`                                                | api, worker          | api: yes; worker: no         | Mainnet RPC. Without it on the worker, holding alerts and auto mode are off.                           |
| `NEXT_PUBLIC_SOLANA_RPC_URL`                                    | web (build)          | no                           | RPC for the browser wallet adapter. Public: never a keyed URL.                                         |
| `NEXT_PUBLIC_API_URL`                                           | web (build)          | no (`http://localhost:4000`) | Where the browser finds the API.                                                                       |
| `WEB_ORIGIN`                                                    | api                  | yes (compose default)        | Allowed browser origin (CORS and cookies).                                                             |
| `DATABASE_URL`                                                  | api, worker, migrate | yes                          | Set by compose for containers. In `.env` it points at the published Postgres port for `npm run dev:*`. |
| `REDIS_URL`                                                     | api, worker          | yes                          | Same as above.                                                                                         |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`             | compose              | no                           | Defaults to `exit_liquidity`.                                                                          |
| `JUPITER_API_URL`                                               | api, worker          | no                           | Defaults to the keyless `https://lite-api.jup.ag/swap/v1`.                                             |
| `JUPITER_API_KEY`                                               | api, worker          | no                           | Only with `https://api.jup.ag/swap/v1`.                                                                |
| `EXECUTOR_PUBLIC_KEY`                                           | api                  | auto mode                    | Address of the executor key. Auto mode is off when empty.                                              |
| `EXECUTOR_SECRET_KEY`                                           | worker               | auto mode                    | Executor secret as a JSON array of 64 numbers. Worker only. It signs sales and pays fees.              |
| `EXIT_GUARD_PROGRAM_ID`                                         | api, worker          | no                           | Empty means the address in `anchor/programs/exit-guard`.                                               |
| `VAPID_PUBLIC_KEY`                                              | api, worker          | push alerts                  | `npx web-push generate-vapid-keys`.                                                                    |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                            | worker               | push alerts                  | Private key worker only. Subject like `mailto:you@example.com`.                                        |
| `SNAPSHOT_INTERVAL_MINUTES`                                     | worker               | no (5)                       | Not in `.env.example` and not passed by compose; set it in the worker's environment if needed.         |
| `AUTO_WATCH_INTERVAL_MINUTES`, `HOLDING_WATCH_INTERVAL_MINUTES` | worker               | no (5, 15)                   | Same: not in `.env.example` or compose.                                                                |

Other API variables with defaults: `NODE_ENV`, `HOST`, `PORT` (4000).

## How the CoinGecko API is used

The client is `packages/coingecko/src/client.ts`. The key is sent as a header, never in URLs, and error messages carry only the path and status. All endpoints are on the Solana network. Responses are cached in Redis by the API (TTLs below).

| Endpoint                                                              | Used for                                                                                                                   |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `/onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Price and pools for wallet valuation, exits, clean-up, report card, Explore and the holding-alerts worker (API cache 45 s) |
| `/onchain/networks/solana/tokens/{address}`                           | Single-token lookups (`GET /tokens/:address`, watchlist)                                                                   |
| `/onchain/simple/networks/solana/token_price/{addresses}`             | The worker's price snapshots for watched tokens                                                                            |
| `/onchain/networks/solana/tokens/{address}/pools`                     | Every pool of a token: splitting an exit across pools; auto-mode liquidity checks in the worker                            |
| `/onchain/networks/solana/pools/{pool}/trades`                        | Whale-sell alerts (worker)                                                                                                 |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}`             | Report card (the market price at the moment of each of your sales: 5-minute, else hourly candles) and Explore backtests    |
| `/onchain/networks/solana/tokens/{address}/info`                      | Health card on Before buying and the risk score (10 min cache)                                                             |
| `/onchain/networks/solana/tokens/{address}/top_holders`               | The exit line ("you are #14 in line", 10 min cache)                                                                        |
| `/onchain/wallets/{address}/pnl`                                      | Real profit/loss (10 min cache)                                                                                            |
| `/onchain/search/pools`, `/search`, `/coins/{id}`                     | Token search and "is this the real token" on Before buying                                                                 |
| `/onchain/networks/solana/trending_pools`                             | Explore: "worst exits right now" (24h and 1h trending pools, 5 min cache)                                                  |

The client also has methods for pool details, wallet trades and top traders that no feature calls yet. Other cache TTLs: wallet valuation 30 s, report card 10 min, backtests 30 min.

Tokens CoinGecko does not track cannot be valued; the app shows that instead of guessing.

**Data by CoinGecko API.** Market data in the app is provided by [CoinGecko API](https://www.coingecko.com/en/api).

## How Solana is used

- **Wallet:** Solana Wallet Adapter with Wallet Standard discovery (Phantom, Solflare, Backpack and others).
- **Sign-In With Solana:** `POST /auth/nonce` issues a single-use message (valid 5 minutes), the wallet signs it, `POST /auth/verify` checks the ed25519 signature and sets an httpOnly session cookie (7 days). Signing the message sends no transaction.
- **RPC methods used** (from reading the code): `getBalance`, `getTokenAccountsByOwner`, `getTokenSupply`, `getAccountInfo`, `getMultipleAccountsInfo`, `getAddressLookupTable`, `getLatestBlockhash`, fee estimation, `sendRawTransaction`, `getSignatureStatuses`, `getBlockHeight`, `getSignaturesForAddress` and `getTransaction` (report card), `getFeeForMessage`.
- **User-signed transactions:** the API builds an unsigned transaction (`POST /sell/prepare`, `POST /cleanup/prepare`, plan creation), the wallet signs it in the browser, and the signed bytes go back through `POST /tx/send`; `GET /tx/:signature` reports status. Our server never holds a user's key.
- **Jupiter:** `/quote` for live quotes, `/swap` and `/swap-instructions` to build swaps (`packages/jupiter`). Exit options and auto mode use it.
- **Clean up:** burns a dead token's balance (`burnChecked`) and closes the token account (`closeAccount`) so the rent (about 0.002 SOL each) returns to the wallet. Up to 8 accounts per transaction; the wallet signs.
- **Auto mode and `exit-guard`** (`anchor/programs/exit-guard`, client in `packages/exit-guard`):
  - Instructions: `create_plan`, `cancel_plan`, `execute_part`, `finish_part`.
  - The plan lives in a PDA at `["plan", owner, mint]`, which is also made the SPL delegate for up to the plan size, set in the same transaction the wallet signs once.
  - A part sale is one transaction: `execute_part` moves the part to the executor, the Jupiter swap pays USDC straight to the wallet's own USDC account, and `finish_part` requires that balance to have grown by at least `min_out`. Otherwise it fails with `BelowLowestPrice` (custom error 6011) and the whole transaction, including the token transfer, is rolled back. The floor is enforced on-chain, not by our server.
  - The wallet can stop at any time: `cancel_plan` closes the plan, and SPL `revoke` removes the permission in one tap.
  - A worker (`apps/worker`) checks active plans and sells due parts from a Redis (BullMQ) queue, signing with the executor key.
  - **The program is not audited.**
- **Deploying the program:** needs a funded upgrade-authority key and is done by the operator. Steps are in [`anchor/README.md`](anchor/README.md). The repo never holds keys.

## Testing

```sh
npm test            # all workspaces (node --test)
npm run typecheck   # all workspaces (tsc)
npm run format:check
npx prettier --write .   # fix formatting (npm run format)
```

Anchor program (see [`anchor/README.md`](anchor/README.md)):

```sh
cd anchor
cargo test -p exit-guard --lib   # host unit tests: parts validation, price check, discriminators, account size
anchor build
```

On-chain test against a local validator (needs the Solana CLI and a built `target/deploy/exit_guard.so`):

```sh
cd anchor
solana-test-validator --reset \
  --bpf-program CzssWzKrV6w9w8VTtAMyESwBirHW3HSCvnGEwkagUV8h target/deploy/exit_guard.so
# in another terminal, from the repo root (use the validator's RPC address, 8899 by default):
npm run test:chain -w @exit-liquidity/exit-guard -- http://127.0.0.1:8899
```

It checks, among other things, that a part paying 1 base unit below the floor is rejected on-chain (`BelowLowestPrice`, 6011) and that no tokens move.

## Project layout

```
apps/
  web/        Next.js App Router frontend (PWA). Talks only to the API, never to CoinGecko.
  api/        Fastify API: wallet sign-in, CoinGecko proxy and cache, transaction building, plans.
  worker/     BullMQ worker: price snapshots, holding alerts and web push, auto-mode sales.
packages/
  coingecko/  Server-only CoinGecko client.
  db/         Drizzle schema, SQL migrations, Postgres client.
  jobs/       Queue names, job payloads, Redis connection.
  jupiter/    Jupiter quote and swap client.
  market/     Shared valuation and exit math.
  solana/     RPC helpers and balances.
  exit-guard/ TypeScript client for the on-chain program, plus the local-validator test.
anchor/       Anchor workspace with the exit-guard program (not audited).
Dockerfile, docker-compose.yml   One-command setup (targets: migrate, api, worker, web).
```

Design notes live in `project/wiki/architecture.md` in the maintainer's project notes; that file is not in this repository.

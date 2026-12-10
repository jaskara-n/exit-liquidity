# Exit Liquidity

See what your Solana tokens are really worth if you sell now. Connect a wallet (no sign-up),
look up tokens with CoinGecko data and keep a watchlist saved under your wallet address.

## Quick start

Needs Docker with Compose v2.

```sh
cp .env.example .env
# Fill in COINGECKO_API_KEY and SESSION_SECRET (openssl rand -hex 32).
docker compose up --build
```

| Service  | URL / port                   | What it is                                         |
| -------- | ---------------------------- | -------------------------------------------------- |
| web      | http://localhost:3000        | Next.js app                                        |
| api      | http://localhost:4000/health | Fastify API server                                 |
| worker   | none                         | BullMQ worker that records CoinGecko prices        |
| postgres | localhost:54320              | Postgres 17 (migrations run by `migrate` on start) |
| redis    | localhost:63790              | Redis 8, the job queue                             |

## Repository layout

```
apps/
  web/        Next.js App Router frontend. Talks only to the API, never to CoinGecko.
  api/        Fastify API: wallet sign-in, CoinGecko proxy, per-wallet data.
  worker/     BullMQ worker: scheduled and on-demand CoinGecko price snapshots.
packages/
  coingecko/  Server-only CoinGecko client (key sent as a header, never in URLs).
  db/         Drizzle schema, SQL migrations and Postgres client.
  jobs/       Queue name, job payload types and Redis connection (API produces, worker consumes).
anchor/       Anchor workspace with the `exit-guard` on-chain program.
```

The API, worker and shared packages are plain TypeScript that Node 24 runs directly
(built-in type stripping), so they have no build step. Code follows two rules for that:
relative imports use the `.ts` extension, and only erasable syntax is allowed (no `enum`,
no constructor parameter properties). `tsc` checks both (`erasableSyntaxOnly`).

## How the CoinGecko API is used

- The key lives only in the `api` and `worker` containers (see `docker-compose.yml`).
  The `web` container and the browser bundle never receive it; the browser calls our API,
  and the API calls CoinGecko.
- `GET /tokens/:address` calls CoinGecko's on-chain token endpoint
  (`/onchain/networks/solana/tokens/{address}`) for price, pool liquidity and 24h volume,
  cached in Redis for 30 seconds.
- The worker calls `/onchain/simple/networks/solana/token_price/{addresses}` every
  `SNAPSHOT_INTERVAL_MINUTES` (default 5) for every watched token, and once right after a
  token is added, and stores the prices in Postgres.
- Tokens CoinGecko does not track cannot be added: every number shown comes from CoinGecko.
- Set `COINGECKO_API_PLAN=pro` for paid plans (`pro-api.coingecko.com`) or `demo` for the free
  Demo plan (`api.coingecko.com`).

## How Solana is used

- **The wallet is the account.** The web app uses Solana Wallet Adapter with Wallet Standard
  discovery, so Phantom, Solflare, Backpack and other standard wallets work without extra code.
- **Sign-in:** the API issues a one-time Sign-In With Solana message
  (`POST /auth/nonce`); the wallet signs it; the API checks the ed25519 signature
  (`POST /auth/verify`), creates the wallet's row on first sign-in and sets an httpOnly session
  cookie. Nonces are single-use and expire after 5 minutes. Signing sends no transaction.
- **Per-wallet data:** watchlist rows are keyed by wallet address (`/me/watchlist`).
- **RPC:** the API reads the SOL balance over `SOLANA_RPC_URL`.
- **On-chain program:** `anchor/programs/exit-guard` stores a wallet's exit plan and the lowest
  sale price it accepts, so the floor is enforced on-chain rather than by our server.

## Development without Docker for the apps

```sh
npm install
docker compose up -d postgres redis   # databases only
npm run db:migrate
npm run dev:api      # http://localhost:4000
npm run dev:worker
npm run dev:web      # http://localhost:3000
```

Checks:

```sh
npm run typecheck
npm test
```

Changing the schema: edit `packages/db/src/schema.ts`, then `npm run db:generate` and commit
the new file in `packages/db/migrations/`.

### Anchor program

```sh
cd anchor
anchor keys sync   # first time: writes your program keypair's ID into the code
anchor build
cargo test         # unit tests for the price floor check
```

## Environment variables

See [`.env.example`](.env.example). Only `NEXT_PUBLIC_*` values reach the browser; they are
inlined at build time, so never put a secret in one.

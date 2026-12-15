#!/usr/bin/env bash
# Deploys exit-guard to devnet and runs a real plan through it (scripts/guard-proof.ts).
#
#   1. Fund a devnet key with ~2.5 SOL at https://faucet.solana.com
#      (the RPC airdrop is closed on devnet). Deploying the ~223 KB program needs
#      ~1.56 SOL of rent; the Orca pool, mints and fees need ~0.3 SOL.
#   2. bash anchor/scripts/devnet-deploy.sh path/to/funded-devnet-key.json
#
# The program keypair is anchor/target/deploy/exit_guard-keypair.json (created by the
# first `anchor build`; git-ignored). Keep it: it is the upgrade path for this address,
# and the same keypair can deploy the same address to mainnet later.
set -euo pipefail
ARG="${1:?usage: devnet-deploy.sh <funded devnet keypair.json>}"
FUNDER="$(cd "$(dirname "$ARG")" && pwd)/$(basename "$ARG")"
cd "$(dirname "$0")/.."
RPC="${DEVNET_RPC_URL:-https://api.devnet.solana.com}"
PROGRAM_KEYPAIR=target/deploy/exit_guard-keypair.json

echo "Deployer: $(solana-keygen pubkey "$FUNDER") ($(solana balance -u "$RPC" "$FUNDER"))"

# Point declare_id!, Anchor.toml and the TS client's DEFAULT_PROGRAM_ID at the program keypair.
anchor keys sync
PROGRAM_ID=$(solana-keygen pubkey "$PROGRAM_KEYPAIR")
sed -i.bak -E "s/DEFAULT_PROGRAM_ID = \"[1-9A-HJ-NP-Za-km-z]+\"/DEFAULT_PROGRAM_ID = \"$PROGRAM_ID\"/" \
  ../packages/exit-guard/src/index.ts && rm ../packages/exit-guard/src/index.ts.bak

anchor build
ls -l target/deploy/exit_guard.so

solana program deploy -u "$RPC" --keypair "$FUNDER" --upgrade-authority "$FUNDER" \
  --program-id "$PROGRAM_KEYPAIR" target/deploy/exit_guard.so
solana program show -u "$RPC" "$PROGRAM_ID"

# A real plan: create, one part sold through an Orca Whirlpool pool, one part rejected
# on-chain below its lowest price, permission removed, plan cancelled.
(cd .. && NODE_USE_ENV_PROXY=1 node apps/worker/scripts/guard-proof.ts \
  --network devnet --rpc "$RPC" --program "$PROGRAM_ID" --funder "$FUNDER" \
  --keys anchor/target/devnet --out anchor/proof/devnet.json)

TUSDC=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("proof/devnet.json","utf8")).tokens.testUsdc)')
cat <<EOF

Done. Put these in .env:
EXIT_GUARD_NETWORK=devnet
EXIT_GUARD_RPC_URL=$RPC
EXIT_GUARD_PROGRAM_ID=$PROGRAM_ID
EXIT_GUARD_OUTPUT_MINT=$TUSDC
EXIT_GUARD_SWAP=orca
NEXT_PUBLIC_EXIT_GUARD_NETWORK=devnet
NEXT_PUBLIC_EXIT_GUARD_RPC_URL=$RPC
NEXT_PUBLIC_EXIT_GUARD_PROGRAM_ID=$PROGRAM_ID
EOF

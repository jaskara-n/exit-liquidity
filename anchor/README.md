# exit-guard (Anchor program)

> **This program has not been audited.** The app shows this notice before a wallet's first auto plan.

exit-guard lets the worker sell parts of a wallet's token on a schedule without the wallet signing each part. The program makes sure no part pays less than the wallet's lowest price.

## How a plan works

1. **The wallet signs one transaction**, which does three things:
   - `create_plan` stores the plan in a PDA at `["plan", owner, mint]`: the executor key, the plan size limit, the end date, and up to 12 parts as `{ amount, min_out }`;
   - SPL `approve` makes that PDA the delegate for up to the plan size;
   - an idempotent create of the wallet's USDC account.
2. **Each due part is sold in one transaction** built by the worker:
   - `execute_part(i)` checks the plan is not expired, the part was not sold, and the size limit is not passed. It must be called top level, and a `finish_part` for the same plan must come later in the transaction. It then moves the part from the wallet to the executor (signed by the PDA as delegate) and records the wallet's USDC balance.
   - The Jupiter swap pays USDC straight into the wallet's USDC account (`destinationTokenAccount`).
   - `finish_part` requires the wallet's USDC balance to have grown by at least `min_out`. Otherwise it fails with `BelowLowestPrice`, and the whole transaction is rolled back, including the transfer.
3. **Stopping a plan:**
   - `cancel_plan` (owner only) closes the plan and refunds its rent.
   - SPL `revoke` removes the permission in one tap. After that no sale can move tokens, even though the plan account still exists.

`min_out = ceil(amount × lowest price)` in USDC base units. The TypeScript client is `packages/exit-guard`; it encodes the instructions by hand and its tests pin the layout.

## Build and test

```bash
cd anchor
cargo test -p exit-guard --lib         # 8 host tests (parts validation, price check, discriminators, account size)
anchor build                           # or: cargo build-sbf (in programs/exit-guard)
```

The release profile in `anchor/Cargo.toml` is tuned for size, because a deployed program's rent deposit grows with its `.so` size (about 6,960 lamports per byte). Measured with `anchor build` on platform-tools v1.57:

| Settings                                  | `exit_guard.so` |
| ----------------------------------------- | --------------- |
| Before: `opt-level = 3`, unwind           | 259,168 bytes   |
| `opt-level = "z"`, `panic = "abort"`, LTO | 222,616 bytes   |

That is 36,552 bytes smaller (-14.1%), roughly 0.25 SOL less rent on deploy.

On-chain test against a local validator. It creates throwaway mints, and the "swap" is a plain USDC transfer:

```bash
solana-test-validator --reset \
  --bpf-program CzssWzKrV6w9w8VTtAMyESwBirHW3HSCvnGEwkagUV8h target/deploy/exit_guard.so
# in another terminal, from the repo root:
npm run test:chain -w @exit-liquidity/exit-guard -- http://127.0.0.1:8899
```

It checks eight things:

- creating a plan and granting permission;
- **a part paying 1 base unit below the floor is rejected on-chain (`BelowLowestPrice`, custom error 6011) and no tokens move**;
- a sale without `finish_part` is rejected (`MissingFinish`);
- a sale at the floor succeeds;
- selling the same part twice is rejected;
- another signer is rejected;
- a sale after `revoke` fails;
- `cancel_plan` closes the account.

## A real plan through a real pool (devnet, and a local copy of devnet)

`apps/worker/scripts/guard-proof.ts` runs the app's own code end to end: the API routes create the
plan (the wallet signs `create_plan` + `approve`), the worker's `executePart` sells parts through an
**Orca Whirlpool** pool (Orca's real devnet program, `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc`, with a
splash pool for a test token and test USDC), then the API removes the permission and cancels the plan.

| Check                                 | Result on a local validator with Orca cloned from devnet (`proof/localnet.json`)             |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| Part 0, lowest price 0.40, pool ~0.50 | sold: `execute_part` → Orca swap → `finish_part`, 49.26 tUSDC received (min 40)              |
| Part 1, lowest price 0.90             | rejected on-chain: `InstructionError [3, Custom 6011]` = `BelowLowestPrice`, no tokens moved |
| Remove permission (one tap)           | `revoke` lands, delegate on the token account is `null`                                      |
| Cancel                                | `cancel_plan` lands, plan account closed                                                     |
| Guard pointed at mainnet              | API refuses the plan (503): "not deployed on mainnet"                                        |

Part 1 is sent with the worker's quote pre-check switched off (`sendBelowFloor`, proof script only):
normally the worker waits instead of sending a part the quote says is below the floor, so this is how
the on-chain check is shown doing the blocking.

**Devnet:** the devnet RPC faucet is closed, so fund a key at https://faucet.solana.com (~2.5 SOL) and run:

```bash
bash anchor/scripts/devnet-deploy.sh path/to/funded-devnet-key.json
```

It syncs the program id, builds, deploys, runs the same proof on devnet (writing `proof/devnet.json`
with Solana Explorer links) and prints the env values to set.

## Deploy

Deploying needs a funded upgrade-authority key, and is done by the operator: the repo never holds keys.

1. Generate a program keypair.
2. Put its address in `declare_id!`, `Anchor.toml` and `EXIT_GUARD_PROGRAM_ID`.
3. Run `anchor build && anchor deploy --provider.cluster mainnet`.
4. Set `EXIT_GUARD_NETWORK=mainnet-beta`, a mainnet `EXIT_GUARD_RPC_URL`, `EXIT_GUARD_PROGRAM_ID`,
   `EXIT_GUARD_SWAP=jupiter`, an empty `EXIT_GUARD_OUTPUT_MINT` (USDC) and the `NEXT_PUBLIC_EXIT_GUARD_*`
   twins. No code changes.

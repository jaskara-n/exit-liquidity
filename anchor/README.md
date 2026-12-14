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

## Deploy

Deploying needs a funded upgrade-authority key, and is done by the operator: the repo never holds keys.

1. Generate a program keypair.
2. Put its address in `declare_id!`, `Anchor.toml` and `EXIT_GUARD_PROGRAM_ID`.
3. Run `anchor build && anchor deploy --provider.cluster mainnet`.

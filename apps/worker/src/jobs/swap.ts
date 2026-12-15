/**
 * Where auto-mode parts are swapped. Jupiter on mainnet (the default). On a cluster
 * Jupiter doesn't serve (devnet), a real Orca Whirlpool pool for the token pair.
 * Either way the output is paid straight into the wallet's own account, because
 * exit-guard's finish_part checks that account's balance grew by the part's min_out.
 */
import type { JupiterClient, JupiterInstruction, SwapInstructions } from "@exit-liquidity/jupiter";
import { fetchSplashPool, swapInstructions as orcaSwapInstructions } from "@orca-so/whirlpools";
import { WhirlpoolDeployment } from "@orca-so/whirlpools-client";
import { address, createNoopSigner, createSolanaRpc, type Instruction } from "@solana/kit";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";

export interface SwapQuote {
  /** Expected output, raw units. */
  outAmount: bigint;
  /** Provider-specific data passed back to `instructions`. */
  raw: unknown;
}

export interface SwapProvider {
  /** Shown in messages, e.g. "Jupiter" or "Orca (devnet)". */
  name: string;
  quote(args: { inputMint: string; outputMint: string; amountRaw: string }): Promise<SwapQuote>;
  /** Instructions for the executor to sell `amountRaw`, paying the output into `destination`. */
  instructions(args: {
    quote: SwapQuote;
    inputMint: string;
    outputMint: string;
    amountRaw: string;
    executor: PublicKey;
    destination: string;
  }): Promise<SwapInstructions>;
}

const SLIPPAGE_BPS = 100;
/** Leaves room in the transaction for the two exit-guard instructions. */
const MAX_ROUTE_ACCOUNTS = 40;

export function jupiterSwap(jupiter: JupiterClient): SwapProvider {
  return {
    name: "Jupiter",
    async quote({ inputMint, outputMint, amountRaw }) {
      const quote = await jupiter.quote({
        inputMint,
        outputMint,
        amount: amountRaw,
        slippageBps: SLIPPAGE_BPS,
        maxAccounts: MAX_ROUTE_ACCOUNTS,
      });
      return { outAmount: BigInt(quote.outAmount), raw: quote };
    },
    instructions({ quote, executor, destination }) {
      return jupiter.swapInstructions({
        quote: quote.raw as Parameters<JupiterClient["swapInstructions"]>[0]["quote"],
        userPublicKey: executor.toBase58(),
        destinationTokenAccount: destination,
        wrapAndUnwrapSol: false,
      });
    },
  };
}

/** kit's AccountRole: bit 0 = writable, bit 1 = signer. */
export function fromKitInstruction(ix: Instruction): JupiterInstruction {
  return {
    programId: ix.programAddress,
    accounts: (ix.accounts ?? []).map((a) => ({
      pubkey: a.address,
      isSigner: (a.role & 2) !== 0,
      isWritable: (a.role & 1) !== 0,
    })),
    data: Buffer.from(ix.data ?? new Uint8Array()).toString("base64"),
  };
}

const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

/**
 * Turns Orca's swap (which pays the signer's own account) into one that pays
 * `destination`: the swap's output account is swapped for `destination`, and the
 * now-unused creation and closing of the signer's output account are dropped.
 */
export function redirectOrcaOutput(
  instructions: Instruction[],
  whirlpoolProgram: string,
  executorOutput: string,
  destination: string,
): SwapInstructions {
  const converted = instructions.map(fromKitInstruction);
  const swapAt = converted.findIndex(
    (ix) =>
      ix.programId === whirlpoolProgram && ix.accounts.some((a) => a.pubkey === executorOutput),
  );
  if (swapAt < 0) throw new Error("Orca returned no swap instruction");
  const swap = converted[swapAt]!;
  const swapInstruction: JupiterInstruction = {
    ...swap,
    accounts: swap.accounts.map((a) =>
      a.pubkey === executorOutput ? { ...a, pubkey: destination } : a,
    ),
  };
  const touchesOutput = (ix: JupiterInstruction) =>
    ix.accounts.some((a) => a.pubkey === executorOutput);
  const before = converted.slice(0, swapAt).filter((ix) => !touchesOutput(ix));
  const after = converted.slice(swapAt + 1).filter((ix) => !touchesOutput(ix));
  const isBudget = (ix: JupiterInstruction) =>
    ix.programId === "ComputeBudget111111111111111111111111111111";
  return {
    computeBudgetInstructions: before.filter(isBudget),
    // The executor's input account is created by partSaleInstructions already.
    setupInstructions: before.filter((ix) => !isBudget(ix) && ix.programId !== ATA_PROGRAM),
    swapInstruction,
    cleanupInstruction: after[0] ?? null,
    otherInstructions: after.slice(1),
    addressLookupTableAddresses: [],
  };
}

/**
 * Orca Whirlpool splash pool for the pair on the guard's cluster (Orca's devnet
 * deployment, or a custom program/config, e.g. cloned onto a local validator).
 */
export function orcaSwap(options: {
  rpcUrl: string;
  deployment?: { programId: string; configAddress: string };
  label?: string;
}): SwapProvider {
  const rpc = createSolanaRpc(options.rpcUrl);
  const deployment = options.deployment
    ? WhirlpoolDeployment.custom(
        address(options.deployment.programId),
        address(options.deployment.configAddress),
      )
    : WhirlpoolDeployment.devnet;

  async function build(inputMint: string, outputMint: string, amountRaw: string, signer: string) {
    const pool = await fetchSplashPool(rpc, address(inputMint), address(outputMint), deployment);
    if (!pool.initialized) throw new Error(`No Orca pool for ${inputMint} / ${outputMint}`);
    const result = await orcaSwapInstructions(
      rpc,
      { inputAmount: BigInt(amountRaw), mint: address(inputMint) },
      pool.address,
      {
        slippageToleranceBps: SLIPPAGE_BPS,
        signer: createNoopSigner(address(signer)),
        whirlpoolDeployment: deployment,
      },
    );
    return { pool, result };
  }

  return {
    name: options.label ?? "Orca",
    async quote({ inputMint, outputMint, amountRaw }) {
      // Quotes don't depend on the signer; any valid address works.
      const { result } = await build(inputMint, outputMint, amountRaw, inputMint);
      return { outAmount: result.quote.tokenEstOut, raw: result.quote };
    },
    async instructions({ inputMint, outputMint, amountRaw, executor, destination }) {
      const { result } = await build(inputMint, outputMint, amountRaw, executor.toBase58());
      const outputMintKey = new PublicKey(outputMint);
      const outputInfo = await rpc
        .getAccountInfo(address(outputMint), { encoding: "base64" })
        .send();
      const executorOutput = getAssociatedTokenAddressSync(
        outputMintKey,
        executor,
        false,
        new PublicKey(outputInfo.value?.owner ?? "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
      ).toBase58();
      return redirectOrcaOutput(
        result.instructions,
        deployment.programId,
        executorOutput,
        destination,
      );
    },
  };
}

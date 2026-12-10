/**
 * Builds one auto-mode sale: [compute budget, executor input account, execute_part,
 * Jupiter setup, Jupiter swap, Jupiter cleanup, finish_part] in a single transaction,
 * so the program's price check and the swap succeed or fail together.
 */
import { executePartInstruction, finishPartInstruction } from "@exit-liquidity/exit-guard";
import type { JupiterInstruction, SwapInstructions } from "@exit-liquidity/jupiter";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";

export function toInstruction(ix: JupiterInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({
      pubkey: new PublicKey(a.pubkey),
      isSigner: a.isSigner,
      isWritable: a.isWritable,
    })),
    data: Buffer.from(ix.data, "base64"),
  });
}

export interface PartSale {
  programId: PublicKey;
  executor: PublicKey;
  plan: PublicKey;
  mint: PublicKey;
  tokenProgram: PublicKey;
  ownerInput: PublicKey;
  ownerOutput: PublicKey;
  partIndex: number;
}

/** The instructions and the positions of the two exit-guard instructions in them. */
export function partSaleInstructions(sale: PartSale, swap: SwapInstructions) {
  // Jupiter swaps from the signer's associated account for the input mint.
  const executorInput = getAssociatedTokenAddressSync(
    sale.mint,
    sale.executor,
    false,
    sale.tokenProgram,
  );
  const instructions: TransactionInstruction[] = [
    ...swap.computeBudgetInstructions.map(toInstruction),
    createAssociatedTokenAccountIdempotentInstruction(
      sale.executor,
      executorInput,
      sale.executor,
      sale.mint,
      sale.tokenProgram,
    ),
  ];
  const executeIndex = instructions.length;
  instructions.push(
    executePartInstruction({
      programId: sale.programId,
      executor: sale.executor,
      plan: sale.plan,
      ownerInput: sale.ownerInput,
      executorInput,
      ownerOutput: sale.ownerOutput,
      mint: sale.mint,
      tokenProgram: sale.tokenProgram,
      partIndex: sale.partIndex,
    }),
    ...swap.setupInstructions.map(toInstruction),
    toInstruction(swap.swapInstruction),
  );
  if (swap.cleanupInstruction) instructions.push(toInstruction(swap.cleanupInstruction));
  const finishIndex = instructions.length;
  instructions.push(
    finishPartInstruction({
      programId: sale.programId,
      executor: sale.executor,
      plan: sale.plan,
      ownerOutput: sale.ownerOutput,
    }),
  );
  return { instructions, executeIndex, finishIndex, executorInput };
}

interface TokenBalance {
  accountIndex: number;
  uiTokenAmount: { amount: string };
}

/**
 * How much a token account received in a confirmed transaction, from its meta.
 * `accountKeys` is static keys, then loaded writable, then loaded readonly addresses.
 */
export function receivedRaw(
  accountKeys: string[],
  account: string,
  pre: TokenBalance[] | null | undefined,
  post: TokenBalance[] | null | undefined,
): bigint | null {
  const index = accountKeys.indexOf(account);
  if (index < 0) return null;
  const before = pre?.find((b) => b.accountIndex === index)?.uiTokenAmount.amount ?? "0";
  const after = post?.find((b) => b.accountIndex === index)?.uiTokenAmount.amount;
  if (after === undefined) return null;
  return BigInt(after) - BigInt(before);
}

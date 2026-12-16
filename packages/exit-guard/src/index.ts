/**
 * Client for the exit-guard Anchor program (anchor/programs/exit-guard).
 *
 * Instructions and the Plan account are encoded by hand with Anchor's conventions
 * (8-byte sha256 discriminators, Borsh little-endian fields) so the API and worker
 * need no IDL loader. `index.test.ts` pins the layout to the program's spec.
 */
import { createHash } from "node:crypto";

import {
  PublicKey,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";

/**
 * The address in the program source's declare_id!, for this package's tests and the local
 * chain test only. The API, worker and web app never fall back to it: they read
 * EXIT_GUARD_PROGRAM_ID and turn auto mode off when it is empty.
 */
export const DEFAULT_PROGRAM_ID = "2sLy7DcX7tP3RxQEUwkNB6xTgxLFF7WsiDnNscb4eCBH";
export const MAX_PARTS = 12;
/** Size of the Plan account (Plan::SPACE in the program); its rent comes back on cancel. */
export const PLAN_ACCOUNT_BYTES =
  8 + 32 * 4 + 8 + 8 + 8 + 1 + 1 + 1 + 32 + 8 + 4 + MAX_PARTS * (8 + 8 + 1);

export function discriminator(namespace: "global" | "account", name: string): Buffer {
  return createHash("sha256").update(`${namespace}:${name}`).digest().subarray(0, 8);
}

const IX = {
  createPlan: discriminator("global", "create_plan"),
  cancelPlan: discriminator("global", "cancel_plan"),
  executePart: discriminator("global", "execute_part"),
  finishPart: discriminator("global", "finish_part"),
} as const;
export const PLAN_DISCRIMINATOR = discriminator("account", "Plan");

/** Custom error codes: Anchor numbers #[error_code] variants from 6000 in declaration order. */
export const ERRORS = [
  "InvalidParts",
  "AlreadyExpired",
  "PlanExpired",
  "InvalidPartIndex",
  "PartAlreadyExecuted",
  "OverSizeLimit",
  "SalePending",
  "NoPendingSale",
  "MissingFinish",
  "NotTopLevel",
  "WrongOutputAccount",
  "BelowLowestPrice",
] as const;
export type ExitGuardErrorName = (typeof ERRORS)[number];
export const errorCode = (name: ExitGuardErrorName) => 6000 + ERRORS.indexOf(name);

export interface PartInput {
  /** Raw input-token amount sold by this part. */
  amount: bigint;
  /** Least raw output-token amount the part must return; the program blocks anything less. */
  minOut: bigint;
}

export interface Part extends PartInput {
  executed: boolean;
}

export interface Plan {
  owner: PublicKey;
  mint: PublicKey;
  outputMint: PublicKey;
  executor: PublicKey;
  sizeLimit: bigint;
  sold: bigint;
  expiresAt: number;
  bump: number;
  pending: boolean;
  pendingPart: number;
  pendingOutput: PublicKey;
  pendingOutputBefore: bigint;
  parts: Part[];
}

export function planAddress(programId: PublicKey, owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("plan"), owner.toBuffer(), mint.toBuffer()],
    programId,
  )[0];
}

const u64 = (value: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(value);
  return b;
};
const i64 = (value: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(value);
  return b;
};
const u32 = (value: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value);
  return b;
};

const meta = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean) => ({
  pubkey,
  isSigner,
  isWritable,
});

export function createPlanInstruction(args: {
  programId: PublicKey;
  owner: PublicKey;
  mint: PublicKey;
  outputMint: PublicKey;
  executor: PublicKey;
  sizeLimit: bigint;
  expiresAt: number;
  parts: PartInput[];
}): TransactionInstruction {
  if (args.parts.length === 0 || args.parts.length > MAX_PARTS)
    throw new Error(`A plan has 1 to ${MAX_PARTS} parts`);
  const data = Buffer.concat([
    IX.createPlan,
    u64(args.sizeLimit),
    i64(BigInt(args.expiresAt)),
    u32(args.parts.length),
    ...args.parts.flatMap((p) => [u64(p.amount), u64(p.minOut)]),
  ]);
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      meta(args.owner, true, true),
      meta(args.mint, false, false),
      meta(args.outputMint, false, false),
      meta(args.executor, false, false),
      meta(planAddress(args.programId, args.owner, args.mint), false, true),
      meta(SystemProgram.programId, false, false),
    ],
    data,
  });
}

export function cancelPlanInstruction(args: {
  programId: PublicKey;
  owner: PublicKey;
  mint: PublicKey;
}) {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      meta(args.owner, true, true),
      meta(planAddress(args.programId, args.owner, args.mint), false, true),
    ],
    data: Buffer.from(IX.cancelPlan),
  });
}

export function executePartInstruction(args: {
  programId: PublicKey;
  executor: PublicKey;
  plan: PublicKey;
  ownerInput: PublicKey;
  executorInput: PublicKey;
  ownerOutput: PublicKey;
  mint: PublicKey;
  tokenProgram: PublicKey;
  partIndex: number;
}) {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      meta(args.executor, true, true),
      meta(args.plan, false, true),
      meta(args.ownerInput, false, true),
      meta(args.executorInput, false, true),
      meta(args.ownerOutput, false, false),
      meta(args.mint, false, false),
      meta(args.tokenProgram, false, false),
      meta(SYSVAR_INSTRUCTIONS_PUBKEY, false, false),
    ],
    data: Buffer.concat([IX.executePart, Buffer.from([args.partIndex])]),
  });
}

export function finishPartInstruction(args: {
  programId: PublicKey;
  executor: PublicKey;
  plan: PublicKey;
  ownerOutput: PublicKey;
}) {
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      meta(args.executor, true, false),
      meta(args.plan, false, true),
      meta(args.ownerOutput, false, false),
    ],
    data: Buffer.from(IX.finishPart),
  });
}

/** Decodes a Plan account's data. Throws when the discriminator doesn't match. */
export function decodePlan(data: Uint8Array): Plan {
  const buf = Buffer.from(data);
  if (!buf.subarray(0, 8).equals(PLAN_DISCRIMINATOR))
    throw new Error("Not an exit-guard Plan account");
  let o = 8;
  const key = () => {
    const k = new PublicKey(buf.subarray(o, o + 32));
    o += 32;
    return k;
  };
  const readU64 = () => {
    const v = buf.readBigUInt64LE(o);
    o += 8;
    return v;
  };
  const readU8 = () => buf.readUInt8(o++);
  const owner = key();
  const mint = key();
  const outputMint = key();
  const executor = key();
  const sizeLimit = readU64();
  const sold = readU64();
  const expiresAt = Number(buf.readBigInt64LE(o));
  o += 8;
  const bump = readU8();
  const pending = readU8() === 1;
  const pendingPart = readU8();
  const pendingOutput = key();
  const pendingOutputBefore = readU64();
  const count = buf.readUInt32LE(o);
  o += 4;
  const parts: Part[] = [];
  for (let i = 0; i < count; i++) {
    parts.push({ amount: readU64(), minOut: readU64(), executed: readU8() === 1 });
  }
  return {
    owner,
    mint,
    outputMint,
    executor,
    sizeLimit,
    sold,
    expiresAt,
    bump,
    pending,
    pendingPart,
    pendingOutput,
    pendingOutputBefore,
    parts,
  };
}

/** The program's custom error name in a failed transaction's error, if any. */
export function exitGuardError(err: unknown): ExitGuardErrorName | null {
  const text = typeof err === "string" ? err : JSON.stringify(err);
  const match = /"Custom":(\d+)/.exec(text);
  if (!match) return null;
  const index = Number(match[1]) - 6000;
  return ERRORS[index] ?? null;
}

/**
 * The failing instruction and its custom error code, from either a transaction status
 * error (`{"InstructionError":[3,{"Custom":6011}]}`) or a simulation failure message
 * ("Error processing Instruction 3: custom program error: 0x177b"). Anchor programs all
 * number errors from 6000, so check `index` is an exit-guard instruction before
 * reading `code` with ERRORS (Jupiter's 6001 is its slippage error).
 */
export function instructionError(err: unknown): { index: number; code: number } | null {
  const text =
    typeof err === "string" ? err : err instanceof Error ? err.message : JSON.stringify(err);
  const json = /"InstructionError":\[(\d+),\{"Custom":(\d+)\}\]/.exec(text);
  if (json) return { index: Number(json[1]), code: Number(json[2]) };
  const sim = /Instruction (\d+): custom program error: 0x([0-9a-fA-F]+)/.exec(text);
  if (sim) return { index: Number(sim[1]), code: parseInt(sim[2]!, 16) };
  return null;
}

/** exit-guard's error name when the instruction at one of `indexes` failed, else null. */
export function exitGuardErrorAt(err: unknown, indexes: number[]): ExitGuardErrorName | null {
  const found = instructionError(err);
  if (!found || !indexes.includes(found.index)) return null;
  return ERRORS[found.code - 6000] ?? null;
}

/**
 * The least raw USDC a part must return for `amountRaw` input tokens sold at no less
 * than `lowestPrice` USDC per whole token. Rounded up so the floor is never undercut.
 */
export function minOutForPrice(args: {
  amountRaw: bigint;
  inputDecimals: number;
  lowestPrice: string;
  outputDecimals: number;
}): bigint {
  const [whole = "0", fraction = ""] = args.lowestPrice.split(".");
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction)) throw new Error("Invalid price");
  const priceScale = 10n ** BigInt(fraction.length);
  const price = BigInt(whole) * priceScale + BigInt(fraction || "0");
  // out = amount / 10^in × price / priceScale × 10^out
  const numerator = args.amountRaw * price * 10n ** BigInt(args.outputDecimals);
  const denominator = priceScale * 10n ** BigInt(args.inputDecimals);
  return (numerator + denominator - 1n) / denominator;
}

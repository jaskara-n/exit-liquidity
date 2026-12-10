/**
 * Jupiter Swap API (v1) client for the API server and worker. Jupiter is used only
 * for the live quote shown before a sale and to build the sale itself; every other
 * number in the app comes from CoinGecko.
 */

export const DEFAULT_JUPITER_API_URL = "https://lite-api.jup.ag/swap/v1";
/** Most priority fee a sale may add (0.001 SOL), so the user's worst-case cost is known. */
export const MAX_PRIORITY_FEE_LAMPORTS = 1_000_000;

export interface JupiterClientOptions {
  /** e.g. https://lite-api.jup.ag/swap/v1 (no key) or https://api.jup.ag/swap/v1 (with key). */
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

export interface RouteLeg {
  swapInfo: {
    ammKey: string;
    label?: string;
    inputMint: string;
    outputMint: string;
    inAmount: string;
    outAmount: string;
    feeAmount?: string;
    feeMint?: string;
  };
  percent: number;
}

/** Jupiter's quote. Passed back unchanged to /swap, so unknown fields are kept. */
export interface Quote {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: "ExactIn" | "ExactOut";
  slippageBps: number;
  priceImpactPct: string;
  routePlan: RouteLeg[];
  contextSlot?: number;
  [key: string]: unknown;
}

export interface QuoteRequest {
  inputMint: string;
  outputMint: string;
  /** Raw integer amount of the input token. */
  amount: string;
  slippageBps: number;
  /** Lower when extra instructions share the transaction. */
  maxAccounts?: number;
}

export interface SwapRequest {
  quote: Quote;
  userPublicKey: string;
  /** Upper bound on the priority fee Jupiter may add, in lamports. */
  maxPriorityFeeLamports?: number;
  /**
   * Token account that receives the output, if not the signer's own (auto mode pays the
   * wallet's USDC account while the executor key signs). Must already exist.
   */
  destinationTokenAccount?: string;
  /** Leave SOL wrapping off when the signer is not the wallet whose SOL it would be. */
  wrapAndUnwrapSol?: boolean;
}

export interface SwapTransaction {
  /** Base64 unsigned v0 transaction. */
  swapTransaction: string;
  lastValidBlockHeight: number;
  prioritizationFeeLamports: number;
  computeUnitLimit: number | null;
}

export interface JupiterInstruction {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  /** Base64. */
  data: string;
}

export interface SwapInstructions {
  computeBudgetInstructions: JupiterInstruction[];
  setupInstructions: JupiterInstruction[];
  swapInstruction: JupiterInstruction;
  cleanupInstruction: JupiterInstruction | null;
  otherInstructions?: JupiterInstruction[];
  addressLookupTableAddresses: string[];
}

export class JupiterError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "JupiterError";
    this.status = status;
    this.code = code;
  }
}

export interface JupiterClient {
  quote(request: QuoteRequest): Promise<Quote>;
  swap(request: SwapRequest): Promise<SwapTransaction>;
  swapInstructions(request: SwapRequest): Promise<SwapInstructions>;
}

export function createJupiterClient(options: JupiterClientOptions = {}): JupiterClient {
  const baseUrl = (options.baseUrl || DEFAULT_JUPITER_API_URL).replace(/\/$/, "");
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.apiKey) headers["x-api-key"] = options.apiKey;

  async function call<T>(path: string, init?: { body: unknown }): Promise<T> {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: init ? "POST" : "GET",
      headers: init ? { ...headers, "content-type": "application/json" } : headers,
      body: init ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: string;
        errorCode?: string;
      } | null;
      throw new JupiterError(
        body?.error ?? `Jupiter ${path.split("?")[0]} failed with ${response.status}`,
        response.status,
        body?.errorCode ?? null,
      );
    }
    return (await response.json()) as T;
  }

  function swapBody(request: SwapRequest) {
    return {
      quoteResponse: request.quote,
      userPublicKey: request.userPublicKey,
      wrapAndUnwrapSol: request.wrapAndUnwrapSol ?? true,
      ...(request.destinationTokenAccount
        ? { destinationTokenAccount: request.destinationTokenAccount }
        : {}),
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: {
        priorityLevelWithMaxLamports: {
          maxLamports: request.maxPriorityFeeLamports ?? MAX_PRIORITY_FEE_LAMPORTS,
          priorityLevel: "high",
        },
      },
    };
  }

  return {
    quote(request) {
      const params = new URLSearchParams({
        inputMint: request.inputMint,
        outputMint: request.outputMint,
        amount: request.amount,
        slippageBps: String(request.slippageBps),
        restrictIntermediateTokens: "true",
      });
      if (request.maxAccounts) params.set("maxAccounts", String(request.maxAccounts));
      return call<Quote>(`/quote?${params}`);
    },

    async swap(request) {
      const body = await call<{
        swapTransaction: string;
        lastValidBlockHeight: number;
        prioritizationFeeLamports?: number;
        computeUnitLimit?: number;
        simulationError?: { error?: string } | string | null;
      }>("/swap", { body: swapBody(request) });
      if (body.simulationError) {
        const message =
          typeof body.simulationError === "string"
            ? body.simulationError
            : (body.simulationError.error ?? "unknown");
        throw new JupiterError(
          `Jupiter could not simulate this sale: ${message}`,
          422,
          "SIMULATION_FAILED",
        );
      }
      return {
        swapTransaction: body.swapTransaction,
        lastValidBlockHeight: body.lastValidBlockHeight,
        prioritizationFeeLamports: body.prioritizationFeeLamports ?? 0,
        computeUnitLimit: body.computeUnitLimit ?? null,
      };
    },

    swapInstructions(request) {
      return call<SwapInstructions>("/swap-instructions", { body: swapBody(request) });
    },
  };
}

/** Route fees Jupiter reports, summed per fee mint (raw units). Empty when the quote omits them. */
export function routeFees(quote: Quote): Map<string, bigint> {
  const fees = new Map<string, bigint>();
  for (const leg of quote.routePlan) {
    const { feeAmount, feeMint } = leg.swapInfo;
    if (!feeAmount || !feeMint || feeAmount === "0") continue;
    fees.set(feeMint, (fees.get(feeMint) ?? 0n) + BigInt(feeAmount));
  }
  return fees;
}

import bs58 from "bs58";

/** True for a base58 string that decodes to a 32-byte Solana public key. */
export function isSolanaAddress(value: string): boolean {
  if (value.length < 32 || value.length > 44) return false;
  try {
    return bs58.decode(value).length === 32;
  } catch {
    return false;
  }
}

export async function getSolBalance(rpcUrl: string, address: string): Promise<number> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [address] }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Solana RPC getBalance failed with ${response.status}`);

  const body = (await response.json()) as { result?: { value: number }; error?: { message: string } };
  if (!body.result) throw new Error(`Solana RPC getBalance error: ${body.error?.message ?? "unknown"}`);
  return body.result.value / 1_000_000_000;
}

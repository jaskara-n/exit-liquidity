/**
 * CoinGecko on-chain wallet endpoints (paid plans): a wallet's trades and its profit
 * and loss per token. Field names follow the Pro API spec.
 */
import {
  stripNetwork,
  toNumber,
  type JsonApiResource,
  type RawTradeAttributes,
} from "./onchain.ts";

/** A trade by one wallet. */
export interface WalletTrade {
  txHash: string;
  kind: "buy" | "sell";
  blockTimestamp: string;
  volumeUsd: number;
  poolAddress: string | null;
  poolDex: string | null;
  from: { address: string; amount: number | null; priceUsd: number | null };
  to: { address: string; amount: number | null; priceUsd: number | null };
}

export interface RawWalletTradeAttributes extends RawTradeAttributes {
  pool_address?: string | null;
  pool_dex?: string | null;
}

export function mapWalletTrade(resource: JsonApiResource<RawWalletTradeAttributes>): WalletTrade {
  const a = resource.attributes;
  return {
    txHash: a.tx_hash,
    kind: a.kind,
    blockTimestamp: a.block_timestamp,
    volumeUsd: toNumber(a.volume_in_usd) ?? 0,
    poolAddress: a.pool_address ? stripNetwork(a.pool_address) : null,
    poolDex: a.pool_dex ?? null,
    from: {
      address: stripNetwork(a.from_token_address),
      amount: toNumber(a.from_token_amount),
      priceUsd: toNumber(a.price_from_in_usd),
    },
    to: {
      address: stripNetwork(a.to_token_address),
      amount: toNumber(a.to_token_amount),
      priceUsd: toNumber(a.price_to_in_usd),
    },
  };
}

/** Profit and loss for one token of one wallet. */
export interface WalletTokenPnl {
  address: string;
  symbol: string;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number | null;
  averageBuyPriceUsd: number | null;
  averageSellPriceUsd: number | null;
  totalBuyCount: number;
  totalSellCount: number;
  totalBuyAmount: number | null;
  totalSellAmount: number | null;
  totalBuyUsd: number | null;
  totalSellUsd: number | null;
}

export interface WalletPnl {
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  tokens: WalletTokenPnl[];
}

export interface RawWalletPnlAttributes {
  total_realized_pnl_usd?: string | null;
  total_unrealized_pnl_usd?: string | null;
  token_stats?: {
    network?: string;
    address: string;
    symbol?: string | null;
    realized_pnl_usd?: string | null;
    unrealized_pnl_usd?: string | null;
    average_buy_price_usd?: string | null;
    average_sell_price_usd?: string | null;
    total_buy_count?: number | null;
    total_sell_count?: number | null;
    total_buy_token_amount?: string | null;
    total_sell_token_amount?: string | null;
    total_buy_usd?: string | null;
    total_sell_usd?: string | null;
  }[];
}

export function mapWalletPnl(a: RawWalletPnlAttributes): WalletPnl {
  return {
    realizedPnlUsd: toNumber(a.total_realized_pnl_usd),
    unrealizedPnlUsd: toNumber(a.total_unrealized_pnl_usd),
    tokens: (a.token_stats ?? [])
      .filter((t) => !t.network || t.network === "solana")
      .map((t) => ({
        address: stripNetwork(t.address),
        symbol: t.symbol ?? "",
        realizedPnlUsd: toNumber(t.realized_pnl_usd) ?? 0,
        unrealizedPnlUsd: toNumber(t.unrealized_pnl_usd),
        averageBuyPriceUsd: toNumber(t.average_buy_price_usd),
        averageSellPriceUsd: toNumber(t.average_sell_price_usd),
        totalBuyCount: t.total_buy_count ?? 0,
        totalSellCount: t.total_sell_count ?? 0,
        totalBuyAmount: toNumber(t.total_buy_token_amount),
        totalSellAmount: toNumber(t.total_sell_token_amount),
        totalBuyUsd: toNumber(t.total_buy_usd),
        totalSellUsd: toNumber(t.total_sell_usd),
      })),
  };
}

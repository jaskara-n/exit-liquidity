import type { BacktestDump, RealValue, ReportCard } from "./api.ts";
import { formatPct, formatPrice, formatUsd, shortAddress } from "./format.ts";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1080;
/** Wallet "shown to if sold" card size. */
export const WALLET_CARD_WIDTH = 1200;
export const WALLET_CARD_HEIGHT = 630;
export const ATTRIBUTION = "Data by CoinGecko API";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Shape check only (base58, 32-44 chars); the API decides whether the address exists. */
export function isBase58Address(value: string): boolean {
  return BASE58.test(value.trim());
}

export type CardTone = "good" | "bad" | "neutral";

export interface CardRow {
  label: string;
  value: string;
  tone: CardTone;
}

export interface CardSpec {
  title: string;
  subtitle: string;
  /** Large headline number. */
  headline: { label: string; value: string; tone: CardTone };
  rows: CardRow[];
  /** Wallet cards: the two real totals, animated on screen and drawn into the PNG. */
  figures?: { shownUsd: number; ifSoldUsd: number };
  footer: string;
  attribution: string;
}

export function walletCard(
  address: string,
  value: RealValue,
  report: ReportCard | null,
  shareUrl: string,
): CardSpec {
  const t = value.totals;
  const rows: CardRow[] = [
    { label: "Wallets show", value: formatUsd(t.shownValueUsd), tone: "neutral" },
    {
      label: "Gap",
      value: t.gapUsd > 0.005 ? `−${formatUsd(t.gapUsd)} (${formatPct(t.gapPct)})` : formatUsd(0),
      tone: t.gapUsd > 0.005 ? "bad" : "neutral",
    },
  ];
  if (report?.available && report.totals.sales > 0) {
    rows.push({
      label: "Slippage cost on past sales",
      value: `${formatUsd(report.totals.slippageUsd)} (${formatPct(report.totals.slippagePct)})`,
      tone: report.totals.slippageUsd > 0.005 ? "bad" : "neutral",
    });
  }
  return {
    title: `Wallet ${shortAddress(address)}`,
    subtitle: "Shown value vs if sold now",
    headline: { label: "If sold now", value: formatUsd(t.ifSoldNowUsd), tone: "neutral" },
    rows,
    figures: { shownUsd: t.shownValueUsd, ifSoldUsd: t.ifSoldNowUsd },
    footer: shareUrl,
    attribution: ATTRIBUTION,
  };
}

/** Screen-reader summary of a card. */
export function cardDescription(spec: CardSpec): string {
  if (spec.figures) {
    return `${spec.title}: ${formatUsd(spec.figures.shownUsd)} shown, ${formatUsd(spec.figures.ifSoldUsd)} if you sold now. ${spec.attribution}`;
  }
  return `${spec.title}: ${spec.headline.label} ${spec.headline.value}. ${spec.attribution}`;
}

export function dumpCard(
  symbol: string | null,
  mint: string,
  dump: BacktestDump,
  positionUsd: number,
  shareUrl: string,
): CardSpec {
  return {
    title: `${symbol ?? shortAddress(mint)} dump`,
    subtitle: `${formatPrice(dump.peakPrice)} → ${formatPrice(dump.troughPrice)} · ${formatUsd(positionUsd)} position`,
    headline: { label: "Price drop", value: `−${formatPct(dump.dropPct)}`, tone: "bad" },
    rows: dump.strategies.map((s) => ({
      label: s.label,
      value: `${formatUsd(s.returnsUsd)} (${formatLoss(s.lossPct)})`,
      tone: s.lossPct > 0 ? "bad" : s.lossPct < 0 ? "good" : "neutral",
    })),
    footer: shareUrl,
    attribution: ATTRIBUTION,
  };
}

/** Loss as a fraction; negative values are gains. */
export function formatLoss(fraction: number): string {
  if (fraction > 0) return `−${formatPct(fraction)}`;
  if (fraction < 0) return `+${formatPct(-fraction)}`;
  return formatPct(0);
}

/** "Sell $1,000.00 → get $612.00 (−38.8%)" */
export function exitSummary(exit: {
  sizeUsd: number;
  returnsUsd: number;
  lossPct: number;
}): string {
  return `Sell ${formatUsd(exit.sizeUsd)} → get ${formatUsd(exit.returnsUsd)} (${formatLoss(exit.lossPct)})`;
}

/** CoinGecko-style percent (-12.3 means -12.3%). */
export function formatChangePct(percent: number | null): string {
  if (percent === null) return "—";
  const abs = `${Math.abs(percent).toFixed(1)}%`;
  return percent < 0 ? `−${abs}` : percent > 0 ? `+${abs}` : abs;
}

/** Greedy word wrap by a character budget; words longer than the budget stay whole. */
export function wrapText(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > maxChars) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export interface CardLayout {
  height: number;
  rowY: number[];
  rowHeight: number;
  footerY: number;
  attributionY: number;
}

/** Vertical positions; the card grows if there are many rows (e.g. many strategies). */
export function layoutCard(rowCount: number): CardLayout {
  const top = 560;
  const rowHeight = 72;
  const rowY = Array.from({ length: rowCount }, (_, i) => top + i * rowHeight);
  const bottom = top + rowCount * rowHeight;
  const height = Math.max(CARD_HEIGHT, bottom + 220);
  return { height, rowY, rowHeight, footerY: height - 110, attributionY: height - 56 };
}

export function cardFileName(spec: CardSpec): string {
  const slug = spec.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `exit-liquidity-${slug || "card"}.png`;
}

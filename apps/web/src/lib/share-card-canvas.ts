import { formatUsd } from "./format.ts";
import {
  CARD_WIDTH,
  WALLET_CARD_HEIGHT,
  WALLET_CARD_WIDTH,
  layoutCard,
  wrapText,
  type CardSpec,
  type CardTone,
} from "./share-card.ts";

const FONT =
  '"Inter Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const BG = "#0b0c0e";
const SURFACE = "#131417";
const BORDER = "rgba(255,255,255,0.1)";
const FG = "#f4f5f6";
const MUTED = "#9aa0a9";
const ACCENT = "#f5a524";
const BAD = "#f2575c";
const GOOD = "#3cc982";
const TONE: Record<CardTone, string> = { good: GOOD, bad: BAD, neutral: FG };

/** Draws the final (static) state of a card onto `canvas` and sizes it. */
export function drawCard(canvas: HTMLCanvasElement, spec: CardSpec) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (spec.figures) drawWallet(canvas, ctx, spec, spec.figures);
  else drawList(canvas, ctx, spec);
}

function drawWallet(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  spec: CardSpec,
  f: { shownUsd: number; ifSoldUsd: number },
) {
  const W = WALLET_CARD_WIDTH;
  const H = WALLET_CARD_HEIGHT;
  canvas.width = W;
  canvas.height = H;
  const pad = 72;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, 0, W, 8);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  ctx.fillStyle = ACCENT;
  ctx.font = `700 28px ${FONT}`;
  ctx.fillText("EXIT LIQUIDITY", pad, 96);
  ctx.textAlign = "right";
  ctx.fillStyle = MUTED;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText(spec.title, W - pad, 96);

  const panelW = 480;
  const panelY = 150;
  const panelH = 250;
  const panels = [
    { x: pad, label: "Wallets show", value: formatUsd(f.shownUsd) },
    { x: W - pad - panelW, label: "If you sold now", value: formatUsd(f.ifSoldUsd) },
  ];
  for (const p of panels) {
    ctx.fillStyle = SURFACE;
    ctx.beginPath();
    ctx.roundRect(p.x, panelY, panelW, panelH, 14);
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.fillStyle = MUTED;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText(p.label, p.x + 36, panelY + 66);
    ctx.fillStyle = FG;
    let size = 88;
    ctx.font = `800 ${size}px ${FONT}`;
    while (ctx.measureText(p.value).width > panelW - 72 && size > 40) {
      size -= 4;
      ctx.font = `800 ${size}px ${FONT}`;
    }
    ctx.fillText(p.value, p.x + 36, panelY + 180);
  }
  ctx.fillStyle = ACCENT;
  ctx.font = `700 64px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText("→", W / 2, panelY + panelH / 2 + 22);

  const gap = f.shownUsd - f.ifSoldUsd;
  ctx.textAlign = "left";
  ctx.font = `600 40px ${FONT}`;
  if (gap > 0.005) {
    const pct = f.shownUsd > 0 ? ` (${((gap / f.shownUsd) * 100).toFixed(1)}%)` : "";
    ctx.fillStyle = BAD;
    ctx.fillText(`−${formatUsd(gap)}${pct} lost to exit costs`, pad, 478);
  } else {
    ctx.fillStyle = GOOD;
    ctx.fillText("No gap: you could sell at the shown value", pad, 478);
  }

  ctx.fillStyle = MUTED;
  ctx.font = `400 24px ${FONT}`;
  ctx.fillText(spec.footer.length > 80 ? `${spec.footer.slice(0, 79)}…` : spec.footer, pad, H - 90);
  ctx.fillStyle = FG;
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText(spec.attribution, pad, H - 44);
}

function drawList(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, spec: CardSpec) {
  const layout = layoutCard(spec.rows.length);
  canvas.width = CARD_WIDTH;
  canvas.height = layout.height;
  const pad = 72;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, CARD_WIDTH, layout.height);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, 0, CARD_WIDTH, 8);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = ACCENT;
  ctx.font = `700 30px ${FONT}`;
  ctx.fillText("EXIT LIQUIDITY", pad, 110);
  ctx.fillStyle = FG;
  ctx.font = `700 60px ${FONT}`;
  ctx.fillText(spec.title, pad, 210);
  ctx.fillStyle = MUTED;
  ctx.font = `400 32px ${FONT}`;
  wrapText(spec.subtitle, 44)
    .slice(0, 2)
    .forEach((line, i) => ctx.fillText(line, pad, 266 + i * 42));
  ctx.font = `500 32px ${FONT}`;
  ctx.fillText(spec.headline.label, pad, 390);
  ctx.fillStyle = TONE[spec.headline.tone];
  ctx.font = `800 128px ${FONT}`;
  ctx.fillText(spec.headline.value, pad, 510);
  spec.rows.forEach((row, i) => {
    const y = layout.rowY[i]! + 40;
    ctx.fillStyle = BORDER;
    ctx.fillRect(pad, layout.rowY[i]! - 20, CARD_WIDTH - pad * 2, 2);
    ctx.textAlign = "left";
    ctx.fillStyle = MUTED;
    ctx.font = `400 32px ${FONT}`;
    ctx.fillText(row.label, pad, y);
    ctx.textAlign = "right";
    ctx.fillStyle = TONE[row.tone];
    ctx.font = `700 34px ${FONT}`;
    ctx.fillText(row.value, CARD_WIDTH - pad, y);
  });
  ctx.textAlign = "left";
  ctx.fillStyle = MUTED;
  ctx.font = `400 26px ${FONT}`;
  ctx.fillText(
    spec.footer.length > 70 ? `${spec.footer.slice(0, 69)}…` : spec.footer,
    pad,
    layout.footerY,
  );
  ctx.fillStyle = FG;
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText(spec.attribution, pad, layout.attributionY);
}

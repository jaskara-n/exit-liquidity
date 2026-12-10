"use client";

import { useEffect, useRef, useState } from "react";

import {
  CARD_WIDTH,
  cardFileName,
  layoutCard,
  wrapText,
  type CardSpec,
  type CardTone,
} from "@/lib/share-card";

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const TONE: Record<CardTone, string> = { good: "#4ade80", bad: "#ff6b6b", neutral: "#f2f2f7" };

function drawCard(canvas: HTMLCanvasElement, spec: CardSpec) {
  const layout = layoutCard(spec.rows.length);
  canvas.width = CARD_WIDTH;
  canvas.height = layout.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const pad = 72;

  ctx.fillStyle = "#0e0f1a";
  ctx.fillRect(0, 0, CARD_WIDTH, layout.height);
  const glow = ctx.createLinearGradient(0, 0, CARD_WIDTH, 0);
  glow.addColorStop(0, "#8b7bff");
  glow.addColorStop(1, "#5ad1ff");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_WIDTH, 10);

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = "#9a9ab0";
  ctx.font = `600 30px ${FONT}`;
  ctx.fillText("EXIT LIQUIDITY", pad, 110);

  ctx.fillStyle = "#f2f2f7";
  ctx.font = `700 60px ${FONT}`;
  ctx.fillText(spec.title, pad, 210);

  ctx.fillStyle = "#9a9ab0";
  ctx.font = `400 32px ${FONT}`;
  wrapText(spec.subtitle, 44)
    .slice(0, 2)
    .forEach((line, i) => ctx.fillText(line, pad, 266 + i * 42));

  ctx.fillStyle = "#9a9ab0";
  ctx.font = `500 32px ${FONT}`;
  ctx.fillText(spec.headline.label, pad, 390);
  ctx.fillStyle = TONE[spec.headline.tone];
  ctx.font = `800 128px ${FONT}`;
  ctx.fillText(spec.headline.value, pad, 510);

  spec.rows.forEach((row, i) => {
    const y = layout.rowY[i]! + 40;
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(pad, layout.rowY[i]! - 20, CARD_WIDTH - pad * 2, 2);
    ctx.textAlign = "left";
    ctx.fillStyle = "#c9c9d8";
    ctx.font = `400 32px ${FONT}`;
    ctx.fillText(row.label, pad, y);
    ctx.textAlign = "right";
    ctx.fillStyle = TONE[row.tone];
    ctx.font = `700 34px ${FONT}`;
    ctx.fillText(row.value, CARD_WIDTH - pad, y);
  });

  ctx.textAlign = "left";
  ctx.fillStyle = "#9a9ab0";
  ctx.font = `400 26px ${FONT}`;
  ctx.fillText(
    spec.footer.length > 70 ? `${spec.footer.slice(0, 69)}…` : spec.footer,
    pad,
    layout.footerY,
  );
  ctx.fillStyle = "#c9c9d8";
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText(spec.attribution, pad, layout.attributionY);
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** Renders `build(pageUrl)` to a canvas and offers share / download / copy link. */
export function ShareCard({
  build,
  label = "Share card",
}: {
  build: (url: string) => CardSpec;
  label?: string;
}) {
  const [spec, setSpec] = useState<CardSpec | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (spec && canvasRef.current) drawCard(canvasRef.current, spec);
  }, [spec]);

  const pageUrl = () => window.location.href;

  async function share() {
    const canvas = canvasRef.current;
    if (!canvas || !spec) return;
    setNote(null);
    try {
      const blob = await toBlob(canvas);
      const file = blob ? new File([blob], cardFileName(spec), { type: "image/png" }) : null;
      if (file && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: spec.title, url: pageUrl() });
      } else if (navigator.share) {
        await navigator.share({ title: spec.title, url: pageUrl() });
      } else {
        setNote("Sharing isn't supported here. Use download or copy link.");
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setNote("Could not open the share sheet.");
    }
  }

  async function download() {
    const canvas = canvasRef.current;
    if (!canvas || !spec) return;
    const blob = await toBlob(canvas);
    if (!blob) return setNote("Could not create the image.");
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = cardFileName(spec);
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(pageUrl());
      setNote("Link copied.");
    } catch {
      setNote("Could not copy the link.");
    }
  }

  if (!spec) {
    return (
      <button
        type="button"
        className="button secondary"
        onClick={() => {
          setNote(null);
          setSpec(build(pageUrl()));
        }}
      >
        {label}
      </button>
    );
  }

  return (
    <div className="share-card">
      <canvas ref={canvasRef} className="share-canvas" aria-label={`${spec.title} share card`} />
      <div className="share-actions">
        <button type="button" className="button" onClick={share}>
          Share
        </button>
        <button type="button" className="button secondary" onClick={download}>
          Download PNG
        </button>
        <button type="button" className="button secondary" onClick={copyLink}>
          Copy link
        </button>
        <button type="button" className="button secondary" onClick={() => setSpec(null)}>
          Close
        </button>
      </div>
      {note && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

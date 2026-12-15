"use client";

import { motion } from "framer-motion";
import { Check, Copy, Download, Share2, X } from "lucide-react";
import { useState } from "react";

import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { CountUp } from "@/components/count-up";
import { formatUsd } from "@/lib/format";
import { cardDescription, cardFileName, type CardSpec, type CardTone } from "@/lib/share-card";
import { drawCard } from "@/lib/share-card-canvas";

const TONE: Record<CardTone, string> = {
  good: "text-good",
  bad: "text-bad",
  neutral: "text-foreground",
};

async function renderPng(spec: CardSpec): Promise<Blob | null> {
  try {
    await document.fonts.load('800 88px "Inter Variable"');
    await document.fonts.load('500 28px "Inter Variable"');
    await document.fonts.ready;
  } catch {
    // Draw with fallback fonts rather than fail.
  }
  const canvas = document.createElement("canvas");
  drawCard(canvas, spec);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function WalletFigures({ spec }: { spec: CardSpec }) {
  const f = spec.figures!;
  const gap = f.shownUsd - f.ifSoldUsd;
  const pct = f.shownUsd > 0 ? (gap / f.shownUsd) * 100 : 0;
  return (
    <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">Wallets show</p>
        <CountUp
          value={f.shownUsd}
          format={formatUsd}
          className="block truncate text-2xl font-extrabold tabular-nums"
        />
      </div>
      <motion.span
        aria-hidden
        className="text-xl font-bold text-primary"
        initial={{ opacity: 0, x: -8 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 20, delay: 0.5 }}
      >
        →
      </motion.span>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">If you sold now</p>
        <CountUp
          value={f.ifSoldUsd}
          format={formatUsd}
          className="block truncate text-2xl font-extrabold tabular-nums"
        />
      </div>
      <motion.p
        className={`col-span-3 mt-1 text-sm font-semibold ${gap > 0.005 ? "text-bad" : "text-good"}`}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 220, damping: 22, delay: 0.8 }}
      >
        {gap > 0.005
          ? `−${formatUsd(gap)} (${pct.toFixed(1)}%) lost to exit costs`
          : "No gap: you could sell at the shown value"}
      </motion.p>
    </div>
  );
}

function ListFigures({ spec }: { spec: CardSpec }) {
  return (
    <div className="mt-4">
      <p className="text-xs text-muted-foreground">{spec.headline.label}</p>
      <motion.p
        className={`text-3xl font-extrabold tabular-nums ${TONE[spec.headline.tone]}`}
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 22, delay: 0.2 }}
      >
        {spec.headline.value}
      </motion.p>
      <ul className="mt-3 divide-y divide-border text-sm">
        {spec.rows.map((row) => (
          <li key={row.label} className="flex justify-between gap-3 py-2">
            <span className="text-muted-foreground">{row.label}</span>
            <span className={`font-semibold tabular-nums ${TONE[row.tone]}`}>{row.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Animated share card with Share / Save image / Copy link. `build(url)` supplies real values. */
export function ShareCard({
  build,
  label = "Share card",
}: {
  build: (url: string) => CardSpec;
  label?: string;
}) {
  const [spec, setSpec] = useState<CardSpec | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const pageUrl = () => window.location.href;

  async function share() {
    if (!spec) return;
    setNote(null);
    try {
      const blob = await renderPng(spec);
      const file = blob ? new File([blob], cardFileName(spec), { type: "image/png" }) : null;
      if (file && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: spec.title,
          text: cardDescription(spec),
          url: pageUrl(),
        });
      } else if (navigator.share) {
        await navigator.share({ title: spec.title, text: cardDescription(spec), url: pageUrl() });
      } else {
        await copyLink();
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setNote("Could not open the share sheet.");
    }
  }

  async function save() {
    if (!spec) return;
    setNote(null);
    const blob = await renderPng(spec);
    if (!blob) return setNote("Could not create the image.");
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = cardFileName(spec);
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    setNote("Saved");
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(pageUrl());
      setNote("Link copied");
    } catch {
      setNote("Could not copy the link.");
    }
  }

  if (!spec) {
    return (
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          setNote(null);
          setSpec(build(pageUrl()));
        }}
      >
        <Share2 aria-hidden />
        {label}
      </Button>
    );
  }

  return (
    <div className="space-y-3">
      <motion.figure
        role="group"
        aria-label={`${spec.title} share card`}
        aria-description={cardDescription(spec)}
        className="m-0 overflow-hidden rounded-lg border border-border bg-surface p-5"
        initial={{ opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 240, damping: 24 }}
      >
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="flex items-center gap-2 font-bold tracking-wide text-primary">
            <BrandMark className="size-4" />
            EXIT LIQUIDITY
          </span>
          <span className="truncate text-muted-foreground">{spec.title}</span>
        </div>
        {spec.figures ? <WalletFigures spec={spec} /> : <ListFigures spec={spec} />}
        <figcaption className="mt-4 text-xs font-medium text-foreground">
          {spec.attribution}
        </figcaption>
      </motion.figure>

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={share}>
          <Share2 aria-hidden />
          Share
        </Button>
        <Button type="button" variant="secondary" onClick={save}>
          <Download aria-hidden />
          Save image
        </Button>
        <Button type="button" variant="secondary" onClick={copyLink}>
          <Copy aria-hidden />
          Copy link
        </Button>
        <Button type="button" variant="ghost" onClick={() => setSpec(null)}>
          <X aria-hidden />
          Close
        </Button>
      </div>
      <p role="status" className="flex min-h-5 items-center gap-1 text-xs text-muted-foreground">
        {note && !note.startsWith("Could") && <Check className="size-3.5 text-good" aria-hidden />}
        {note}
      </p>
    </div>
  );
}

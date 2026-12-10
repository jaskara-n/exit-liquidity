export interface SeriesPoint {
  at: string;
  shownUsd: number;
  realUsd: number;
}

export interface ChartGeometry {
  shownPath: string;
  realPath: string;
  min: number;
  max: number;
  firstAt: number;
  lastAt: number;
}

/**
 * Maps both series onto one SVG box with a shared Y scale (so the gap between
 * them is honest) and time on the X axis. Needs at least 2 valid points.
 */
export function scaleSeries(
  points: SeriesPoint[],
  width: number,
  height: number,
  pad: { top: number; right: number; bottom: number; left: number },
): ChartGeometry | null {
  const valid = points
    .map((p) => ({ t: Date.parse(p.at), shown: p.shownUsd, real: p.realUsd }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.shown) && Number.isFinite(p.real))
    .sort((a, b) => a.t - b.t);
  if (valid.length < 2) return null;

  const firstAt = valid[0]!.t;
  const lastAt = valid[valid.length - 1]!.t;
  const values = valid.flatMap((p) => [p.shown, p.real]);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max === min) {
    // Flat data: give the line some room instead of dividing by zero.
    const room = Math.abs(max) * 0.05 || 1;
    min -= room;
    max += room;
  }
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const x = (t: number) =>
    pad.left + (lastAt === firstAt ? 0 : ((t - firstAt) / (lastAt - firstAt)) * innerW);
  const y = (v: number) => pad.top + (1 - (v - min) / (max - min)) * innerH;
  const round = (n: number) => Math.round(n * 100) / 100;
  const path = (pick: (p: (typeof valid)[number]) => number) =>
    valid.map((p, i) => `${i === 0 ? "M" : "L"}${round(x(p.t))} ${round(y(pick(p)))}`).join(" ");
  return {
    shownPath: path((p) => p.shown),
    realPath: path((p) => p.real),
    min,
    max,
    firstAt,
    lastAt,
  };
}

import { utcHourToLocalMinutes } from "./digest-hour.ts";

/**
 * Re-indexes 24 hourly counts from UTC hours to the viewer's local hours.
 * `offsetMinutes` is `Date#getTimezoneOffset()`. In half-hour zones each UTC hour
 * lands in the local hour it starts in.
 */
export function rotateHoursToLocal(byHourUtc: readonly number[], offsetMinutes: number): number[] {
  const local = new Array<number>(24).fill(0);
  for (let utc = 0; utc < 24; utc++) {
    const hour = Math.floor(utcHourToLocalMinutes(utc, offsetMinutes) / 60);
    local[hour] = (local[hour] ?? 0) + (byHourUtc[utc] ?? 0);
  }
  return local;
}

export function priceResolutionLabel(resolution: "5m" | "1h"): string {
  return resolution === "5m" ? "5-min candle" : "1-hour candle";
}

export const REPORT_PAGE_SIZE = 20;

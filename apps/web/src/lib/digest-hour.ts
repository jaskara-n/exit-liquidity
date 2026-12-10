const DAY_MIN = 24 * 60;

/**
 * `offsetMinutes` is what `Date#getTimezoneOffset()` returns: minutes to add to
 * local time to get UTC (negative east of Greenwich).
 */
export function utcHourToLocalMinutes(utcHour: number, offsetMinutes: number): number {
  return (((utcHour * 60 - offsetMinutes) % DAY_MIN) + DAY_MIN) % DAY_MIN;
}

/** The whole UTC hour closest to a local time of day (minutes since local midnight). */
export function localMinutesToUtcHour(localMinutes: number, offsetMinutes: number): number {
  const utcMin = (((localMinutes + offsetMinutes) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return Math.round(utcMin / 60) % 24;
}

export function formatClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The 24 UTC hours, each labelled with the local clock time it falls on, in local order. */
export function digestHourOptions(offsetMinutes: number): { utcHour: number; label: string }[] {
  return Array.from({ length: 24 }, (_, utcHour) => ({
    utcHour,
    local: utcHourToLocalMinutes(utcHour, offsetMinutes),
  }))
    .sort((a, b) => a.local - b.local)
    .map(({ utcHour, local }) => ({ utcHour, label: formatClock(local) }));
}

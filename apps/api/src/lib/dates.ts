import { z } from "zod";

/** The platform targets Moroccan candidates, so day boundaries default to Morocco time. */
export const DEFAULT_TIMEZONE = "Africa/Casablanca";

export const DAY_MS = 24 * 60 * 60 * 1000;

export function isValidTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z
  .string()
  .trim()
  .max(64)
  .refine(isValidTimezone, "Unknown timezone (use an IANA name such as Africa/Casablanca)");

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Calendar day (YYYY-MM-DD) of an instant in the given timezone. */
export function dayKey(date: Date, timeZone: string): string {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter.format(date);
}

export function addDays(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The last `count` day keys ending at `todayKey`, oldest first. */
export function lastDayKeys(todayKey: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(todayKey, i - (count - 1)));
}

/**
 * Study streaks from the set of days with activity.
 * The current streak is not broken until a full day is missed: if you have not
 * studied yet today, yesterday's streak still counts.
 */
export function computeStreaks(days: Iterable<string>, todayKey: string) {
  const active = new Set(days);

  let cursor = active.has(todayKey) ? todayKey : addDays(todayKey, -1);
  let current = 0;
  while (active.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }

  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of [...active].sort()) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }

  return { current, longest };
}

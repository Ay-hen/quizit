import { clsx, type ClassValue } from "clsx";
import type { Difficulty, PerformanceLevel } from "./types";

export const cn = (...inputs: ClassValue[]) => clsx(inputs);

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${m.toString().padStart(2, "0")} min`;
  if (m > 0) return `${m} min ${sec.toString().padStart(2, "0")} s`;
  return `${sec} s`;
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = m.toString().padStart(2, "0");
  const ss = sec.toString().padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatDate(iso: string, locale: string, opts?: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(locale, opts ?? { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(iso),
  );
}

export function shortDay(isoDay: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(
    new Date(`${isoDay}T12:00:00Z`),
  );
}

export function timeAgo(iso: string, locale: string): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  return rtf.format(Math.round(diff / 86400), "day");
}

export const DIFFICULTY_ORDER: Difficulty[] = ["easy", "medium", "hard"];

export const LEVEL_TONE: Record<PerformanceLevel, "success" | "accent" | "warn" | "danger"> = {
  excellent: "success",
  very_good: "success",
  good: "accent",
  needs_improvement: "warn",
  keep_practicing: "danger",
};

/** Score colour for a 0-20 grade. */
export function scoreTone(score: number): "success" | "accent" | "warn" | "danger" {
  if (score >= 14) return "success";
  if (score >= 10) return "accent";
  return score >= 8 ? "warn" : "danger";
}

export const pluralize = (n: number, one: string, many: string) => (n === 1 ? one : many);

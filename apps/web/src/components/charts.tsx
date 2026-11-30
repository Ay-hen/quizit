import type { CSSProperties } from "react";

/** Recharts reads these as plain CSS values, so charts follow the light/dark theme. */
export const C = {
  accent: "rgb(var(--accent))",
  primary: "rgb(var(--primary))",
  success: "rgb(var(--success))",
  danger: "rgb(var(--danger))",
  warn: "rgb(var(--warn))",
  muted: "rgb(var(--muted))",
  line: "rgb(var(--line))",
  surface: "rgb(var(--surface))",
};

export const tooltipStyle: CSSProperties = {
  background: "rgb(var(--surface))",
  border: "1px solid rgb(var(--line))",
  borderRadius: 8,
  fontSize: 13,
  color: "rgb(var(--ink))",
  boxShadow: "0 8px 24px -8px rgb(15 23 42 / 0.2)",
};

export const axisProps = {
  stroke: "rgb(var(--muted))",
  tick: { fontSize: 12, fill: "rgb(var(--muted))" },
  tickLine: false,
  axisLine: false,
} as const;

import { Badge, ProgressBar } from "./ui";
import { useT } from "../lib/i18n";
import type { MasteryItem, MasteryStatus } from "../lib/types";

export const masteryName = (m: MasteryItem) => m.topic?.name ?? m.subcategory?.name ?? m.category?.name ?? "";
export const masteryPath = (m: MasteryItem) =>
  m.topic ? [m.category?.name, m.subcategory?.name].filter(Boolean).join(" · ") : m.subcategory ? (m.category?.name ?? "") : "";

export function StatusBadge({ status }: { status: MasteryStatus }) {
  const t = useT();
  const map: Record<MasteryStatus, [string, "neutral" | "danger" | "warn" | "accent" | "success"]> = {
    insufficient_data: [t("Not enough data"), "neutral"],
    weak: [t("Weak"), "danger"],
    developing: [t("Developing"), "warn"],
    strong: [t("Strong"), "accent"],
    mastered: [t("Mastered"), "success"],
  };
  const [label, tone] = map[status];
  return <Badge tone={tone}>{label}</Badge>;
}

export function masteryTone(value: number) {
  return value < 40 ? "danger" : value < 70 ? "warn" : value < 90 ? "accent" : "success";
}

export function MasteryBar({ item }: { item: MasteryItem }) {
  return <ProgressBar value={item.mastery} tone={masteryTone(item.mastery)} label={masteryName(item)} />;
}

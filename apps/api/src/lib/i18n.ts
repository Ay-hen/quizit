import { z } from "zod";

export const localeSchema = z.enum(["fr", "en"]);
export type LocaleCode = z.infer<typeof localeSchema>;

/** Picks the requested translation, falling back to French (the default language). */
export function pickTranslation<T extends { locale: string }>(
  items: readonly T[],
  locale: LocaleCode,
): T | undefined {
  return (
    items.find((item) => item.locale === locale) ??
    items.find((item) => item.locale === "fr") ??
    items[0]
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

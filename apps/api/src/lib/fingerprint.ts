import { createHash } from "node:crypto";

/**
 * Normalizes text for duplicate detection: removes accents, lowercases and
 * collapses whitespace. Symbols are kept on purpose, so "10 / 4" and "10 * 4"
 * in code questions are not treated as the same question.
 */
export function normalizeText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function fingerprintOf(text: string): string {
  return createHash("sha256").update(normalizeText(text)).digest("hex");
}

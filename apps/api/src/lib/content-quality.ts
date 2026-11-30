import type { QuestionImport } from "@qcm/shared";
import { normalizeText } from "./fingerprint.js";

/**
 * Automated quality checks for the question bank. They catch the mistakes that
 * schema validation cannot: translations that drifted apart, copy-paste duplicates,
 * and writing habits that make questions guessable.
 */

const CODE_SPAN = /`([^`]+)`/g;

export function codeSpans(text: string): string[] {
  return [...text.matchAll(CODE_SPAN)].map((match) => match[1].trim());
}

function stripCode(text: string): string {
  return text.replace(CODE_SPAN, " ");
}

/** Numbers outside code, so "2,5" (French) and "2.5" (English) compare equal. */
export function digitTokens(text: string): string[] {
  return (stripCode(text).match(/\d+/g) ?? [])
    .map((digits) => digits.replace(/^0+(?=\d)/, ""))
    .sort();
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

// Unaccented, so they match normalizeText() output. Words shared by both languages are left out.
const FRENCH_WORDS = new Set([
  "le", "la", "les", "des", "du", "un", "une", "est", "sont", "quel", "quelle", "quels",
  "quelles", "que", "qui", "dans", "pour", "par", "avec", "sur", "et", "ou", "ne", "pas",
  "au", "aux", "ce", "cette", "ces", "ete", "etre", "comment", "lequel", "laquelle", "ses",
]);
const ENGLISH_WORDS = new Set([
  "the", "is", "are", "of", "to", "in", "for", "with", "which", "what", "that", "this",
  "and", "not", "does", "do", "how", "when", "from", "by", "it", "be", "was", "were", "its",
]);

function languageHits(text: string) {
  // Acronyms such as IT, SQL or RH are not words of either language ("IT" is not the English "it").
  const words = (stripCode(text).match(/\p{L}+/gu) ?? []).filter(
    (word) => !(word.length >= 2 && word === word.toUpperCase()),
  );
  let fr = 0;
  let en = 0;
  for (const word of words) {
    const normalized = normalizeText(word);
    if (FRENCH_WORDS.has(normalized)) fr++;
    if (ENGLISH_WORDS.has(normalized)) en++;
  }
  return { fr, en };
}

const NONE_OF_THE_ABOVE =
  /(toutes les (r[eé]ponses|propositions)|aucune de ces|aucune des|all of the above|none of the above)/i;

export type QualityResult = { errors: string[]; warnings: string[] };

export function checkQuestionQuality(q: QuestionImport): QualityResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // ---- translations must describe the same question
  if (!sameList(codeSpans(q.text.fr), codeSpans(q.text.en))) {
    errors.push("code in the question differs between French and English");
  }
  if (!sameList(digitTokens(q.text.fr), digitTokens(q.text.en))) {
    errors.push("numbers in the question differ between French and English");
  }
  if (!sameList(digitTokens(q.explanation.fr), digitTokens(q.explanation.en))) {
    errors.push("numbers in the explanation differ between French and English");
  }
  q.options.forEach((option, index) => {
    if (!sameList(digitTokens(option.fr), digitTokens(option.en))) {
      errors.push(`numbers in option ${index + 1} differ between French and English`);
    }
    if (!sameList(codeSpans(option.fr), codeSpans(option.en))) {
      errors.push(`code in option ${index + 1} differs between French and English`);
    }
  });

  // ---- each language should look like its language
  for (const [field, texts] of [
    ["question", q.text],
    ["explanation", q.explanation],
  ] as const) {
    const fr = languageHits(texts.fr);
    const en = languageHits(texts.en);
    if (fr.fr + fr.en >= 3 && fr.en > fr.fr) warnings.push(`French ${field} looks like English`);
    if (en.fr + en.en >= 3 && en.fr > en.en) warnings.push(`English ${field} looks like French`);
  }

  if (q.text.fr === q.text.en && codeSpans(q.text.fr).length === 0) {
    warnings.push("question text is identical in French and English");
  }

  // ---- teaching quality
  if (q.explanation.fr.length < 60 || q.explanation.en.length < 60) {
    warnings.push("explanation is very short (explain why the answer is right and the others are not)");
  }
  for (const locale of ["fr", "en"] as const) {
    const ratio = q.explanation[locale].length / Math.max(1, q.explanation[locale === "fr" ? "en" : "fr"].length);
    if (q.explanation.fr.length > 80 && (ratio > 2 || ratio < 0.5)) {
      warnings.push("French and English explanations differ a lot in length");
      break;
    }
  }
  if (q.options.some((o) => NONE_OF_THE_ABOVE.test(o.fr) || NONE_OF_THE_ABOVE.test(o.en))) {
    warnings.push('avoid "all/none of the above": options are shuffled');
  }

  return { errors, warnings };
}

// -------------------------------------------------------------- duplicates

const STOP_WORDS = new Set([...FRENCH_WORDS, ...ENGLISH_WORDS, "de", "l", "d", "qu", "est", "ce"]);

function similarityTokens(text: string): Set<string> {
  const spans = codeSpans(text).map((span) => `code:${normalizeText(span)}`);
  const words = (normalizeText(stripCode(text)).match(/[a-z0-9]{2,}/g) ?? []).filter(
    (word) => !STOP_WORDS.has(word),
  );
  return new Set([...words, ...spans]);
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Pairs of questions whose wording is nearly the same (small questions are skipped). */
export function findNearDuplicates(
  items: readonly { id: string; text: string }[],
  threshold = 0.8,
): { a: string; b: string; score: number }[] {
  const tokens = items.map((item) => similarityTokens(item.text));
  const pairs: { a: string; b: string; score: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    if (tokens[i].size < 4) continue;
    for (let j = i + 1; j < items.length; j++) {
      if (tokens[j].size < 4) continue;
      const score = jaccard(tokens[i], tokens[j]);
      if (score >= threshold) pairs.push({ a: items[i].id, b: items[j].id, score });
    }
  }
  return pairs;
}

// -------------------------------------------------------------------- bias

/** Share of questions where the correct option is strictly the longest one (about 25% by chance). */
export function correctIsLongestShare(questions: readonly QuestionImport[]): number {
  if (questions.length === 0) return 0;
  let longest = 0;
  for (const q of questions) {
    const lengths = q.options.map((option) => option.en.length);
    const correct = lengths[q.correct];
    if (lengths.every((length, index) => index === q.correct || length < correct)) longest++;
  }
  return longest / questions.length;
}

/** Share of questions whose correct answer sits at each option position. */
export function positionShares(questions: readonly QuestionImport[], positions = 4): number[] {
  const counts = Array.from({ length: positions }, () => 0);
  for (const q of questions) if (q.correct < positions) counts[q.correct]++;
  return counts.map((count) => (questions.length === 0 ? 0 : count / questions.length));
}

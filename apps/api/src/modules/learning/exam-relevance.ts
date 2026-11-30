import { clamp } from "./learning.config.js";

/**
 * How relevant a subject is for Moroccan public-sector IT / engineering competitive
 * exams, 0..1.
 *
 * IMPORTANT: these are EDITORIAL STARTING VALUES, not measured data. No verified past
 * paper is in the question bank yet. They should be recalibrated from real past exams
 * (count how often each subject appears) and kept here, in one place.
 */
export const CATEGORY_RELEVANCE: Record<string, number> = {
  dev: 0.8,
  algorithms: 0.85,
  databases: 0.85,
  networks: 0.8,
  os: 0.7,
  cybersecurity: 0.65,
  data: 0.6,
  ai: 0.55,
  math: 0.65,
  french: 0.55,
  english: 0.55,
  general: 0.5,
};

/** Overrides by "category/subcategory". */
export const SUBCATEGORY_RELEVANCE: Record<string, number> = {
  "databases/sql": 0.95,
  "algorithms/algorithms-complexity": 0.9,
  "algorithms/data-structures": 0.9,
  "networks/tcp-ip-osi": 0.9,
  "networks/ip-addressing": 0.85,
  "os/linux": 0.8,
  "dev/java": 0.8,
  "dev/python": 0.75,
  "dev/oop": 0.8,
  "dev/programming-fundamentals": 0.8,
  "dev/javascript-typescript": 0.7,
  "networks/fundamentals": 0.8,
  "networks/http-https": 0.75,
  "general/general-it": 0.7,
  "general/moroccan-institutions": 0.5,
  "ai/machine-learning": 0.6,
};

const DEFAULT_RELEVANCE = 0.5;
/** A verified past-exam question is worth more than an original one on the same subject. */
export const PAST_EXAM_BONUS = 0.25;

export function examRelevance(input: {
  categorySlug: string;
  subcategorySlug: string;
  source: "ORIGINAL" | "PAST_EXAM";
}): number {
  const base =
    SUBCATEGORY_RELEVANCE[`${input.categorySlug}/${input.subcategorySlug}`] ??
    CATEGORY_RELEVANCE[input.categorySlug] ??
    DEFAULT_RELEVANCE;
  return clamp(base + (input.source === "PAST_EXAM" ? PAST_EXAM_BONUS : 0));
}

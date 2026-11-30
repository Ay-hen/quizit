/**
 * How to start a fresh attempt "like this one" from the results page. A new attempt always
 * draws and shuffles again (questions and options), so retrying never replays the old order.
 * Built only from what was stored on the attempt; it never contains answers.
 */
export type RetryPlan = {
  kind: "standard" | "adaptive" | "mistakes";
  examSlug?: string;
  category?: string;
  subcategory?: string;
  difficulty?: "easy" | "medium" | "hard";
  questionCount: number;
  mode: "PRACTICE" | "EXAM";
  correctionMode: "IMMEDIATE" | "AFTER_SUBMISSION";
  timeLimitMinutes?: number;
  randomOrder: true;
};

const DIFFICULTIES = new Set(["easy", "medium", "hard"]);
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function slugOf(value: unknown): string | undefined {
  return typeof value === "string" && SLUG.test(value) ? value : undefined;
}

export function buildRetryPlan(attempt: {
  filters: unknown;
  requestedQuestions: number;
  mode: "PRACTICE" | "EXAM";
  correctionMode: "IMMEDIATE" | "AFTER_SUBMISSION";
  timeLimitSeconds: number | null;
}): RetryPlan {
  const f = (attempt.filters && typeof attempt.filters === "object" ? attempt.filters : {}) as Record<string, unknown>;
  const kind: RetryPlan["kind"] =
    f.strategy === "adaptive" ? "adaptive" : f.source === "mistakes" ? "mistakes" : "standard";

  const examSlug = kind === "standard" ? slugOf(f.examSlug) : undefined;
  const category = examSlug ? undefined : slugOf(f.category);
  const subcategory = examSlug || !category ? undefined : slugOf(f.subcategory);
  const difficulty =
    kind !== "adaptive" && typeof f.difficulty === "string" && DIFFICULTIES.has(f.difficulty)
      ? (f.difficulty as RetryPlan["difficulty"])
      : undefined;

  return {
    kind,
    ...(examSlug ? { examSlug } : {}),
    ...(category ? { category } : {}),
    ...(subcategory ? { subcategory } : {}),
    ...(difficulty ? { difficulty } : {}),
    questionCount: Math.min(200, Math.max(1, attempt.requestedQuestions)),
    // The notebook retry endpoint is practice only.
    mode: kind === "mistakes" ? "PRACTICE" : attempt.mode,
    correctionMode: attempt.correctionMode,
    ...(attempt.timeLimitSeconds ? { timeLimitMinutes: Math.max(1, Math.round(attempt.timeLimitSeconds / 60)) } : {}),
    randomOrder: true,
  };
}

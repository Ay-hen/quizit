/**
 * Every tunable number of the adaptive learning engine lives here, so behaviour can be
 * adjusted after looking at real user data without touching the algorithms.
 * Pure module: no database, no framework.
 */

export type RankingWeights = {
  weakness: number;
  revision: number;
  novelty: number;
  relevance: number;
};

export type LearningConfig = {
  /** Priority Score = sum(weight x factor); weights are normalised to sum to 1. */
  weights: RankingWeights;
  mastery: {
    /** Mastery of a topic with no data. */
    prior: number;
    /** Long-run weight of the latest result (the 0.8 / 0.2 baseline). */
    baseAlpha: number;
    /** Early answers move the estimate faster: alpha = max(baseAlpha, 1 / (attempts + warmup)). */
    warmup: number;
    maxAlpha: number;
    /** Multiplier on alpha, by [result][difficulty]: hard successes and easy failures weigh more. */
    difficultyFactor: {
      correct: Record<"EASY" | "MEDIUM" | "HARD", number>;
      incorrect: Record<"EASY" | "MEDIUM" | "HARD", number>;
    };
    /** Extra weight of a wrong answer that follows two or more wrong answers. */
    repeatedMistakeFactor: number;
    /** Unpracticed mastery above the prior halves every this many days (forgetting). */
    forgettingHalfLifeDays: number;
    /** How many recent results are kept per row. */
    recentWindow: number;
  };
  confidence: {
    /** confidence = n / (n + halfSamples), then reduced for erratic results. */
    halfSamples: number;
  };
  weakness: {
    /** Below this many graded answers a topic is "insufficient data", never "weak". */
    minAttempts: number;
    minConfidence: number;
    weakBelow: number;
    developingBelow: number;
    masteredAtLeast: number;
    /** recent accuracy this far under earlier accuracy counts as declining. */
    decliningDrop: number;
    staleAfterDays: number;
    /** easy accuracy - hard accuracy at least this, with enough attempts on both. */
    difficultyGap: number;
    difficultyGapMinAttempts: number;
    /** wrong answers among the last `repeatedMistakeWindow` results. */
    repeatedMistakeCount: number;
    repeatedMistakeWindow: number;
    maxPriorityAreas: number;
  };
  spacedRepetition: {
    baseIntervalsDays: number[];
    maxIntervalDays: number;
    /** Answers closer together than this belong to one study session: the schedule moves once. */
    sameSessionHours: number;
    /** interval multiplier bounds applied from mastery and consistency. */
    minFactor: number;
    maxFactor: number;
  };
  difficulty: {
    /** Every N consecutive correct answers raise the level. */
    stepUpStreak: number;
    /** Every N consecutive wrong answers lower it. */
    stepDownStreak: number;
    startLevel: number;
  };
  selection: {
    maxPerTopicShare: number;
    maxPerSubcategoryShare: number;
    /** Share of the session above which mastered, not-due topics are held back. */
    masteredPenalty: number;
    /** Questions answered more recently than this are skipped (relaxed if nothing else is left). */
    recentCooldownHours: number;
    /** Score multiplier per extra pick from the same topic / subcategory. */
    topicRepeatPenalty: number;
    subcategoryRepeatPenalty: number;
  };
  session: {
    /** Initial split of a 25 question session. */
    base: { weak: number; spaced: number; unseen: number; explore: number };
  };
};

export const DEFAULT_LEARNING_CONFIG: LearningConfig = {
  weights: { weakness: 0.45, revision: 0.25, novelty: 0.15, relevance: 0.15 },
  mastery: {
    prior: 0.5,
    baseAlpha: 0.2,
    warmup: 3,
    maxAlpha: 0.6,
    difficultyFactor: {
      correct: { EASY: 0.75, MEDIUM: 1, HARD: 1.3 },
      incorrect: { EASY: 1.3, MEDIUM: 1, HARD: 0.75 },
    },
    repeatedMistakeFactor: 1.25,
    forgettingHalfLifeDays: 60,
    recentWindow: 20,
  },
  confidence: { halfSamples: 4 },
  weakness: {
    minAttempts: 4,
    minConfidence: 0.35,
    weakBelow: 0.4,
    developingBelow: 0.7,
    masteredAtLeast: 0.9,
    decliningDrop: 0.25,
    staleAfterDays: 14,
    difficultyGap: 0.4,
    difficultyGapMinAttempts: 3,
    repeatedMistakeCount: 3,
    repeatedMistakeWindow: 6,
    maxPriorityAreas: 3,
  },
  spacedRepetition: {
    baseIntervalsDays: [1, 3, 7, 14, 30],
    maxIntervalDays: 90,
    sameSessionHours: 6,
    minFactor: 0.7,
    maxFactor: 1.3,
  },
  difficulty: { stepUpStreak: 3, stepDownStreak: 2, startLevel: 1 },
  selection: {
    maxPerTopicShare: 0.25,
    maxPerSubcategoryShare: 0.5,
    masteredPenalty: 0.5,
    recentCooldownHours: 12,
    topicRepeatPenalty: 0.7,
    subcategoryRepeatPenalty: 0.85,
  },
  session: { base: { weak: 12, spaced: 6, unseen: 4, explore: 3 } },
};

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function merge<T>(base: T, patch: DeepPartial<T> | undefined): T {
  if (!patch) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue;
    const current = out[key];
    out[key] =
      value && typeof value === "object" && !Array.isArray(value) && current && typeof current === "object"
        ? merge(current, value as DeepPartial<typeof current>)
        : value;
  }
  return out as T;
}

export function normalizeWeights(weights: RankingWeights): RankingWeights {
  const values = Object.values(weights);
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    throw new Error("Ranking weights must be finite and not negative");
  }
  const sum = values.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new Error("Ranking weights must not all be zero");
  return {
    weakness: weights.weakness / sum,
    revision: weights.revision / sum,
    novelty: weights.novelty / sum,
    relevance: weights.relevance / sum,
  };
}

/** Defaults + overrides, with the ranking weights normalised so they always sum to 1. */
export function resolveConfig(overrides?: DeepPartial<LearningConfig>): LearningConfig {
  const merged = merge(DEFAULT_LEARNING_CONFIG, overrides);
  return { ...merged, weights: normalizeWeights(merged.weights) };
}

/** "weakness=0.5,revision=0.2,novelty=0.15,relevance=0.15" (any subset, any order). */
export function parseWeights(raw: string | undefined): Partial<RankingWeights> | undefined {
  if (!raw?.trim()) return undefined;
  const result: Partial<RankingWeights> = {};
  for (const part of raw.split(",")) {
    const [key, value] = part.split("=").map((s) => s.trim());
    if (!["weakness", "revision", "novelty", "relevance"].includes(key)) {
      throw new Error(`LEARNING_WEIGHTS: unknown factor "${key}"`);
    }
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
      throw new Error(`LEARNING_WEIGHTS: invalid value for ${key}`);
    }
    result[key as keyof RankingWeights] = number;
  }
  return result;
}

let cached: LearningConfig | null = null;

/** Process-wide configuration; ranking weights can be overridden with LEARNING_WEIGHTS. */
export function getLearningConfig(): LearningConfig {
  if (!cached) {
    const weights = parseWeights(process.env.LEARNING_WEIGHTS);
    cached = resolveConfig(weights ? { weights } : undefined);
  }
  return cached;
}

export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

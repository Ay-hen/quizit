import { clamp, type LearningConfig } from "./learning.config.js";
import type { MasteryState, Observation, Difficulty } from "./learning-state.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// ------------------------------------------------------------ recent results

/** Trailing wrong answers of a "1"/"0" string (oldest first). */
export function consecutiveIncorrect(recent: string): number {
  let n = 0;
  for (let i = recent.length - 1; i >= 0 && recent[i] === "0"; i--) n++;
  return n;
}

/** Accuracy of the last `window` results, or null when there are none. */
export function recentAccuracy(recent: string, window = 5): number | null {
  const slice = recent.slice(-window);
  if (slice.length === 0) return null;
  return [...slice].filter((c) => c === "1").length / slice.length;
}

/**
 * 1 when results are stable (all right, all wrong), 0 when they alternate every time.
 * Null with fewer than 3 results: not enough to judge.
 */
export function consistency(recent: string): number | null {
  if (recent.length < 3) return null;
  let flips = 0;
  for (let i = 1; i < recent.length; i++) if (recent[i] !== recent[i - 1]) flips++;
  return 1 - flips / (recent.length - 1);
}

// ------------------------------------------------------------------ the model

/**
 * The initial baseline from the specification: M_new = 0.8 x M_old + 0.2 x R.
 * Kept as a named function so it stays testable and recognisable.
 */
export function baselineEwma(previous: number, result: 0 | 1, alpha = 0.2): number {
  return (1 - alpha) * previous + alpha * result;
}

/**
 * Forgetting: mastery above the prior decays towards it with a half-life. Low mastery is
 * left alone: not practicing does not make a weak topic better.
 */
export function decayMastery(
  mastery: number,
  last: Date | null,
  now: Date,
  cfg: LearningConfig,
): number {
  if (!last || mastery <= cfg.mastery.prior) return mastery;
  const days = Math.max(0, (now.getTime() - last.getTime()) / DAY_MS);
  const keep = Math.pow(0.5, days / cfg.mastery.forgettingHalfLifeDays);
  return cfg.mastery.prior + (mastery - cfg.mastery.prior) * keep;
}

/**
 * Estimator contract. A Bayesian Knowledge Tracing model (or any other) can replace
 * EWMA by implementing this interface and being registered in MODELS; the rest of the
 * system (schedule, difficulty, ranking) only reads `mastery` and the counters.
 */
export interface MasteryModel {
  readonly id: string;
  /** Mastery after one graded answer. `state` is the state BEFORE the answer. */
  update(state: MasteryState, observation: Observation, cfg: LearningConfig): number;
}

export const ewmaModel: MasteryModel = {
  id: "ewma-v1",
  update(state, obs, cfg) {
    const c = cfg.mastery;
    const base = decayMastery(state.mastery, state.lastPracticedAt, obs.at, cfg);
    let alpha = Math.max(c.baseAlpha, 1 / (state.attempts + c.warmup));
    alpha *= (obs.correct ? c.difficultyFactor.correct : c.difficultyFactor.incorrect)[obs.difficulty];
    if (!obs.correct && consecutiveIncorrect(state.recentOutcomes) >= 2) {
      alpha *= c.repeatedMistakeFactor;
    }
    alpha = clamp(alpha, 0, c.maxAlpha);
    return clamp(baselineEwma(base, obs.correct ? 1 : 0, alpha));
  },
};

export const MODELS: Record<string, MasteryModel> = { [ewmaModel.id]: ewmaModel };
export const DEFAULT_MODEL: MasteryModel = ewmaModel;

// ---------------------------------------------------------- derived read-side

/** Mastery as of `now`, including forgetting since the last practice. */
export function effectiveMastery(state: MasteryState, now: Date, cfg: LearningConfig): number {
  return decayMastery(state.mastery, state.lastPracticedAt, now, cfg);
}

/**
 * How much to trust the estimate: grows with the number of graded answers and shrinks
 * when recent results are erratic. 0 with no data.
 */
export function confidence(state: MasteryState, cfg: LearningConfig): number {
  const n = state.attempts;
  if (n <= 0) return 0;
  const sample = n / (n + cfg.confidence.halfSamples);
  const stability = consistency(state.recentOutcomes) ?? 1;
  return clamp(sample * (0.7 + 0.3 * stability));
}

export function accuracy(state: MasteryState): number | null {
  return state.attempts > 0 ? state.correct / state.attempts : null;
}

export function averageResponseSeconds(state: MasteryState): number | null {
  return state.timedAttempts > 0 ? state.responseTimeSeconds / state.timedAttempts : null;
}

/** Highest difficulty answered correctly at least twice with 60%+ accuracy. */
export function handledDifficulty(state: MasteryState): Difficulty | null {
  let handled: Difficulty | null = null;
  for (const level of ["EASY", "MEDIUM", "HARD"] as const) {
    const stats = state.byDifficulty[level];
    if (stats.correct >= 2 && stats.correct / stats.attempts >= 0.6) handled = level;
  }
  return handled;
}

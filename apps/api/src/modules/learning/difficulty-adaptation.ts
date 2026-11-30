import type { LearningConfig } from "./learning.config.js";
import { consecutiveIncorrect, consistency, recentAccuracy } from "./mastery.js";
import { levelOf, type Difficulty, type MasteryState } from "./learning-state.js";

/**
 * New difficulty level after one answer (applied while updating a state).
 *  - every `stepUpStreak` correct answers in a row: harder (only if the answered
 *    question was at least at the current level and recent accuracy is high);
 *  - every `stepDownStreak` wrong answers in a row: easier (only if the question was not
 *    harder than the current level);
 *  - anything else: unchanged, i.e. inconsistent results keep the level.
 */
export function nextDifficultyLevel(
  input: {
    level: number;
    recentOutcomes: string;
    consecutiveCorrect: number;
    answeredDifficulty: Difficulty;
    correct: boolean;
  },
  cfg: LearningConfig,
): number {
  const { level } = input;
  const answered = levelOf(input.answeredDifficulty);

  if (input.correct) {
    const streak = input.consecutiveCorrect;
    const accuracy = recentAccuracy(input.recentOutcomes, 5) ?? 0;
    if (streak > 0 && streak % cfg.difficulty.stepUpStreak === 0 && answered >= level && accuracy >= 0.8) {
      return Math.min(2, level + 1);
    }
    return level;
  }

  const wrongRun = consecutiveIncorrect(input.recentOutcomes);
  if (wrongRun > 0 && wrongRun % cfg.difficulty.stepDownStreak === 0 && answered <= level) {
    return Math.max(0, level - 1);
  }
  return level;
}

export type DifficultyPattern = "new" | "rising" | "struggling" | "inconsistent" | "steady";

export type DifficultyPlan = {
  /** 0 easy, 1 medium, 2 hard. */
  targetLevel: number;
  pattern: DifficultyPattern;
  /** Struggling: favour easier questions and the basics of the topic. */
  reinforceFundamentals: boolean;
  /** Inconsistent: stay at this level and give more practice. */
  extraPractice: boolean;
};

/** What the engine should do about difficulty for a topic, from its current state. */
export function difficultyPlan(state: MasteryState, cfg: LearningConfig): DifficultyPlan {
  const targetLevel = state.difficultyLevel;
  const recent = state.recentOutcomes;
  const acc = recentAccuracy(recent, 5);
  const wrongRun = consecutiveIncorrect(recent);

  if (state.attempts < 2) {
    return { targetLevel, pattern: "new", reinforceFundamentals: false, extraPractice: false };
  }
  if (wrongRun >= cfg.difficulty.stepDownStreak || (acc !== null && recent.length >= 3 && acc <= 0.4)) {
    return { targetLevel, pattern: "struggling", reinforceFundamentals: true, extraPractice: false };
  }
  if (
    state.consecutiveCorrect >= cfg.difficulty.stepUpStreak ||
    (acc !== null && recent.length >= 4 && acc >= 0.8)
  ) {
    return { targetLevel, pattern: "rising", reinforceFundamentals: false, extraPractice: false };
  }
  const flips = consistency(recent);
  if (flips !== null && recent.length >= 6 && flips < 0.5 && acc !== null && acc > 0.4 && acc < 0.8) {
    return { targetLevel, pattern: "inconsistent", reinforceFundamentals: false, extraPractice: true };
  }
  return { targetLevel, pattern: "steady", reinforceFundamentals: false, extraPractice: false };
}

/**
 * How well a question of `questionLevel` suits a learner aiming at `plan`:
 * 1 exact, 0.8 one step away, 0.5 two steps. When struggling, harder questions are
 * penalised further (reinforce fundamentals).
 */
export function difficultyFit(questionLevel: number, plan: DifficultyPlan): number {
  const delta = questionLevel - plan.targetLevel;
  let fit = [1, 0.8, 0.5][Math.min(2, Math.abs(delta))];
  if (plan.reinforceFundamentals && delta > 0) fit *= 0.7;
  return fit;
}

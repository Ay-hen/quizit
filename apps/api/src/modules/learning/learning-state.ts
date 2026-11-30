import type { LearningConfig } from "./learning.config.js";
import { DEFAULT_MODEL, consecutiveIncorrect, consistency, type MasteryModel } from "./mastery.js";
import { nextDifficultyLevel } from "./difficulty-adaptation.js";
import { scheduleReview } from "./spaced-repetition.js";

export type Difficulty = "EASY" | "MEDIUM" | "HARD";
export const DIFFICULTIES: readonly Difficulty[] = ["EASY", "MEDIUM", "HARD"];
export const levelOf = (d: Difficulty) => DIFFICULTIES.indexOf(d);

/** What the engine knows about one (user, category | subcategory | topic). */
export type MasteryState = {
  mastery: number;
  attempts: number;
  correct: number;
  consecutiveCorrect: number;
  /** "1" correct / "0" wrong, oldest first, capped. */
  recentOutcomes: string;
  byDifficulty: Record<Difficulty, { attempts: number; correct: number }>;
  /** 0 easy, 1 medium, 2 hard: the level currently aimed at. */
  difficultyLevel: number;
  timedAttempts: number;
  responseTimeSeconds: number;
  lastPracticedAt: Date | null;
  reviewStage: number;
  stageChangedAt: Date | null;
  nextReviewAt: Date | null;
};

/** One graded answer. */
export type Observation = {
  correct: boolean;
  difficulty: Difficulty;
  at: Date;
  /** Only when reliably measured (immediate correction mode). */
  responseSeconds?: number | null;
};

export function emptyState(cfg: LearningConfig): MasteryState {
  return {
    mastery: cfg.mastery.prior,
    attempts: 0,
    correct: 0,
    consecutiveCorrect: 0,
    recentOutcomes: "",
    byDifficulty: {
      EASY: { attempts: 0, correct: 0 },
      MEDIUM: { attempts: 0, correct: 0 },
      HARD: { attempts: 0, correct: 0 },
    },
    difficultyLevel: cfg.difficulty.startLevel,
    timedAttempts: 0,
    responseTimeSeconds: 0,
    lastPracticedAt: null,
    reviewStage: 0,
    stageChangedAt: null,
    nextReviewAt: null,
  };
}

/**
 * Applies ONE graded answer to a state and returns the new state (the input is not
 * modified). Mastery comes from the pluggable model; counters, difficulty level and
 * review schedule are model independent.
 */
export function applyObservation(
  state: MasteryState,
  obs: Observation,
  cfg: LearningConfig,
  model: MasteryModel = DEFAULT_MODEL,
): MasteryState {
  const mastery = model.update(state, obs, cfg);
  const recentOutcomes = (state.recentOutcomes + (obs.correct ? "1" : "0")).slice(
    -cfg.mastery.recentWindow,
  );
  const consecutiveCorrect = obs.correct ? state.consecutiveCorrect + 1 : 0;

  const byDifficulty = {
    ...state.byDifficulty,
    [obs.difficulty]: {
      attempts: state.byDifficulty[obs.difficulty].attempts + 1,
      correct: state.byDifficulty[obs.difficulty].correct + (obs.correct ? 1 : 0),
    },
  };

  const timed =
    obs.responseSeconds != null && obs.responseSeconds > 0 && Number.isFinite(obs.responseSeconds);

  const difficultyLevel = nextDifficultyLevel(
    {
      level: state.difficultyLevel,
      recentOutcomes,
      consecutiveCorrect,
      answeredDifficulty: obs.difficulty,
      correct: obs.correct,
    },
    cfg,
  );

  const schedule = scheduleReview(
    {
      reviewStage: state.reviewStage,
      stageChangedAt: state.stageChangedAt,
      nextReviewAt: state.nextReviewAt,
    },
    {
      correct: obs.correct,
      now: obs.at,
      mastery,
      consistency: consistency(recentOutcomes),
      consecutiveIncorrect: consecutiveIncorrect(recentOutcomes),
    },
    cfg,
  );

  return {
    mastery,
    attempts: state.attempts + 1,
    correct: state.correct + (obs.correct ? 1 : 0),
    consecutiveCorrect,
    recentOutcomes,
    byDifficulty,
    difficultyLevel,
    timedAttempts: state.timedAttempts + (timed ? 1 : 0),
    responseTimeSeconds: state.responseTimeSeconds + (timed ? Math.round(obs.responseSeconds!) : 0),
    lastPracticedAt: obs.at,
    ...schedule,
  };
}

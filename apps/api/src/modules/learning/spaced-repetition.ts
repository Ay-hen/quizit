import { clamp, type LearningConfig } from "./learning.config.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type ReviewSchedule = {
  reviewStage: number;
  stageChangedAt: Date | null;
  nextReviewAt: Date | null;
};

/**
 * Days until the next review at `stage` (number of successful spaced reviews so far):
 * 1, 3, 7, 14, 30, then x1.5 per stage up to the cap. `factor` adapts it to the learner.
 */
export function intervalDays(stage: number, factor: number, cfg: LearningConfig): number {
  const base = cfg.spacedRepetition.baseIntervalsDays;
  const last = base.length - 1;
  const raw =
    stage <= last ? base[stage] : base[last] * Math.pow(1.5, stage - last);
  return Math.min(cfg.spacedRepetition.maxIntervalDays, Math.max(1, raw * factor));
}

/**
 * Adapts the interval to performance: strong, stable mastery stretches it (up to
 * maxFactor), weak or erratic mastery shortens it (down to minFactor).
 */
export function intervalFactor(
  mastery: number,
  consistency: number | null,
  cfg: LearningConfig,
): number {
  const { minFactor, maxFactor } = cfg.spacedRepetition;
  const stability = consistency ?? 0.5;
  // mastery 0.5 and stability 0.5 -> neutral 1.0
  const score = (mastery - 0.5) * 1.2 + (stability - 0.5) * 0.4;
  return clamp(1 + score, minFactor, maxFactor);
}

/**
 * Next review schedule after one graded answer.
 *  - first answer ever: first review in 1 day, whatever the result;
 *  - answers within `sameSessionHours` of the last schedule change belong to the same
 *    study session: the stage does not move again (a mistake still pulls the review
 *    to at most 1 day away);
 *  - correct and due: next stage; correct but early (cramming): nothing changes;
 *  - wrong: back two stages, to the start after repeated mistakes.
 */
export function scheduleReview(
  previous: ReviewSchedule,
  ctx: {
    correct: boolean;
    now: Date;
    mastery: number;
    consistency: number | null;
    consecutiveIncorrect: number;
  },
  cfg: LearningConfig,
): ReviewSchedule {
  const { now } = ctx;
  const factor = intervalFactor(ctx.mastery, ctx.consistency, cfg);
  const at = (stage: number): ReviewSchedule => ({
    reviewStage: stage,
    stageChangedAt: now,
    nextReviewAt: new Date(now.getTime() + intervalDays(stage, factor, cfg) * DAY_MS),
  });

  if (!previous.nextReviewAt || !previous.stageChangedAt) return at(0);

  const sinceChange = now.getTime() - previous.stageChangedAt.getTime();
  if (sinceChange < cfg.spacedRepetition.sameSessionHours * HOUR_MS) {
    if (!ctx.correct) {
      const cap = new Date(now.getTime() + DAY_MS);
      if (previous.nextReviewAt > cap) return { ...previous, nextReviewAt: cap };
    }
    return previous;
  }

  if (ctx.correct) {
    const due = now >= previous.nextReviewAt;
    return due ? at(previous.reviewStage + 1) : previous;
  }
  return at(ctx.consecutiveIncorrect >= 2 ? 0 : Math.max(0, previous.reviewStage - 2));
}

/**
 * 0 when not due; 0.5 the moment a review becomes due, rising to 1 once it is a full
 * interval overdue. Always within [0, 1].
 */
export function revisionUrgency(
  schedule: Pick<ReviewSchedule, "reviewStage" | "nextReviewAt">,
  now: Date,
  cfg: LearningConfig,
): number {
  if (!schedule.nextReviewAt || now < schedule.nextReviewAt) return 0;
  const overdueDays = (now.getTime() - schedule.nextReviewAt.getTime()) / DAY_MS;
  const planned = Math.max(1, intervalDays(schedule.reviewStage, 1, cfg));
  return clamp(0.5 + 0.5 * (overdueDays / planned));
}

import { clamp, type LearningConfig } from "./learning.config.js";
import {
  accuracy,
  averageResponseSeconds,
  confidence,
  consecutiveIncorrect,
  effectiveMastery,
  handledDifficulty,
} from "./mastery.js";
import { difficultyPlan, type DifficultyPlan } from "./difficulty-adaptation.js";
import { revisionUrgency } from "./spaced-repetition.js";
import type { Difficulty, MasteryState } from "./learning-state.js";
import type { ScopeLevel } from "./topics.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export type MasteryStatus = "insufficient_data" | "weak" | "developing" | "strong" | "mastered";

/** A stored profile row. */
export type ProfileRow = {
  level: ScopeLevel;
  key: string;
  categoryId: string;
  subcategoryId: string | null;
  topic: string | null;
  state: MasteryState;
};

export type Assessment = {
  row: ProfileRow;
  /** Mastery as of now (forgetting included), 0..1. */
  mastery: number;
  confidence: number;
  accuracy: number | null;
  recentAccuracy: number | null;
  status: MasteryStatus;
  daysSincePractice: number | null;
  due: boolean;
  urgency: number;
  handledDifficulty: Difficulty | null;
  avgResponseSeconds: number | null;
  plan: DifficultyPlan;
  flags: {
    declining: boolean;
    stale: boolean;
    difficultyGap: boolean;
    repeatedMistakes: boolean;
  };
  /** Higher = needs attention sooner. Used to order weakness lists. */
  attentionScore: number;
};

function ratio(correct: number, attempts: number): number | null {
  return attempts > 0 ? correct / attempts : null;
}

export function assess(row: ProfileRow, now: Date, cfg: LearningConfig): Assessment {
  const s = row.state;
  const w = cfg.weakness;
  const mastery = effectiveMastery(s, now, cfg);
  const conf = confidence(s, cfg);
  const recent = s.recentOutcomes;

  const enough = s.attempts >= w.minAttempts && conf >= w.minConfidence;
  const status: MasteryStatus = !enough
    ? "insufficient_data"
    : mastery < w.weakBelow
      ? "weak"
      : mastery < w.developingBelow
        ? "developing"
        : mastery < w.masteredAtLeast
          ? "strong"
          : "mastered";

  // Declining: the last 5 results against the (up to 15) before them.
  const last5 = recent.slice(-5);
  const earlier = recent.slice(0, -5);
  const acc = (text: string) =>
    text.length ? [...text].filter((c) => c === "1").length / text.length : null;
  const lastAcc = acc(last5);
  const earlierAcc = acc(earlier);
  const declining =
    last5.length === 5 &&
    earlier.length >= 3 &&
    lastAcc !== null &&
    earlierAcc !== null &&
    earlierAcc - lastAcc >= w.decliningDrop;

  const daysSince = s.lastPracticedAt
    ? Math.max(0, (now.getTime() - s.lastPracticedAt.getTime()) / DAY_MS)
    : null;
  const stale = daysSince !== null && daysSince >= w.staleAfterDays;

  const easy = s.byDifficulty.EASY;
  const hard = s.byDifficulty.HARD;
  const easyAcc = ratio(easy.correct, easy.attempts);
  const hardAcc = ratio(hard.correct, hard.attempts);
  const difficultyGap =
    easy.attempts >= w.difficultyGapMinAttempts &&
    hard.attempts >= w.difficultyGapMinAttempts &&
    easyAcc !== null &&
    hardAcc !== null &&
    easyAcc >= 0.7 &&
    easyAcc - hardAcc >= w.difficultyGap;

  const windowed = recent.slice(-w.repeatedMistakeWindow);
  const wrongInWindow = [...windowed].filter((c) => c === "0").length;
  const repeatedMistakes =
    wrongInWindow >= w.repeatedMistakeCount || consecutiveIncorrect(recent) >= 3;

  const attentionScore =
    s.attempts === 0
      ? 0
      : (1 - mastery) * (0.5 + 0.5 * conf) +
        (declining ? 0.1 : 0) +
        (repeatedMistakes ? 0.05 : 0);

  return {
    row,
    mastery,
    confidence: conf,
    accuracy: accuracy(s),
    recentAccuracy: lastAcc,
    status,
    daysSincePractice: daysSince,
    due: s.nextReviewAt !== null && now >= s.nextReviewAt,
    urgency: revisionUrgency(s, now, cfg),
    handledDifficulty: handledDifficulty(s),
    avgResponseSeconds: averageResponseSeconds(s),
    plan: difficultyPlan(s, cfg),
    flags: { declining, stale, difficultyGap, repeatedMistakes },
    attentionScore: clamp(attentionScore, 0, 2),
  };
}

export type WeaknessReport = {
  /** Subcategories to work on first (weak ones, or the least developed if none is weak). */
  priorityAreas: Assessment[];
  weakCategories: Assessment[];
  weakSubcategories: Assessment[];
  weakTopics: Assessment[];
  /** Topics where the same kind of mistake keeps coming back. */
  frequentlyMisunderstood: Assessment[];
  declining: Assessment[];
  /** Practiced before, but not for a while, or whose review is overdue. */
  needsRevision: Assessment[];
  /** Fine on easy questions, struggling on hard ones. */
  difficultyGaps: Assessment[];
  strongest: Assessment[];
  /** Rows with too little data to judge: reported as such, never as weak. */
  insufficientData: number;
};

const byAttention = (a: Assessment, b: Assessment) => b.attentionScore - a.attentionScore;

export function buildWeaknessReport(assessments: Assessment[], cfg: LearningConfig): WeaknessReport {
  const level = (l: ScopeLevel) => assessments.filter((a) => a.row.level === l);
  const weak = (l: ScopeLevel) => level(l).filter((a) => a.status === "weak").sort(byAttention);

  const subcategories = level("SUBCATEGORY");
  let priority = weak("SUBCATEGORY");
  if (priority.length === 0) {
    priority = subcategories.filter((a) => a.status === "developing").sort(byAttention);
  }

  const detailed = assessments.filter((a) => a.row.level !== "CATEGORY");
  return {
    priorityAreas: priority.slice(0, cfg.weakness.maxPriorityAreas),
    weakCategories: weak("CATEGORY"),
    weakSubcategories: weak("SUBCATEGORY"),
    weakTopics: weak("TOPIC"),
    frequentlyMisunderstood: detailed
      .filter((a) => a.flags.repeatedMistakes && a.status !== "insufficient_data")
      .sort(byAttention),
    declining: detailed.filter((a) => a.flags.declining).sort(byAttention),
    needsRevision: detailed
      .filter((a) => a.flags.stale || a.due)
      .sort((a, b) => b.urgency - a.urgency || (b.daysSincePractice ?? 0) - (a.daysSincePractice ?? 0)),
    difficultyGaps: detailed.filter((a) => a.flags.difficultyGap).sort(byAttention),
    strongest: subcategories
      .filter((a) => a.status === "strong" || a.status === "mastered")
      .sort((a, b) => b.mastery - a.mastery),
    insufficientData: assessments.filter((a) => a.status === "insufficient_data").length,
  };
}

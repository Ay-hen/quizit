import { prisma } from "../../config/prisma.js";
import { DAY_MS, computeStreaks, dayKey, lastDayKeys } from "../../lib/dates.js";
import type { LocaleCode } from "../../lib/i18n.js";
import { loadSubcategoryLookup } from "../../lib/taxonomy-lookup.js";
import { fromDbDifficulty } from "../../lib/difficulty.js";
import { getStatistics } from "../progress/progress.service.js";
import { getLearningConfig, type LearningConfig } from "./learning.config.js";
import { buildInsights, type NamedAssessment } from "./insights.js";
import { effectiveMastery } from "./mastery.js";
import {
  applyAnswers,
  describeAssessment,
  loadProfileRows,
  namesFromLookup,
  type GradedAnswer,
  type LearningDb,
  type Names,
  type ScopeStates,
} from "./learning-profile.service.js";
import {
  loadQuestionMetas,
  replayAnswerSelect,
  toGradedAnswer,
  type ReplayAnswerRow,
  type ReplayDb,
} from "./profile-rebuild.js";
import { assess, buildWeaknessReport, type Assessment } from "./weakness.js";

/** Replay is capped: beyond this many answers the oldest are ignored (series start later). */
export const MAX_REPLAY_ANSWERS = 20_000;

const round1 = (v: number) => Math.round(v * 10) / 10;

// ------------------------------------------------------------- mastery views

export async function getMasteryView(
  userId: string,
  opts: { locale: LocaleCode; level?: "category" | "subcategory" | "topic"; category?: string },
) {
  const now = new Date();
  const cfg = getLearningConfig();
  const [rows, lookup] = await Promise.all([loadProfileRows(userId), loadSubcategoryLookup(opts.locale)]);
  const names = namesFromLookup(lookup);

  const items = rows
    .map((r) => assess(r, now, cfg))
    .filter((a) => a.row.state.attempts > 0)
    .map((a) => describeAssessment(a, names))
    .filter((d) => !opts.category || d.category?.slug === opts.category);

  const pick = (level: string) =>
    items.filter((d) => d.level === level).sort((a, b) => a.mastery - b.mastery);
  const view = {
    categories: pick("category"),
    subcategories: pick("subcategory"),
    topics: pick("topic"),
  };
  if (!opts.level) return view;
  const key = { category: "categories", subcategory: "subcategories", topic: "topics" }[opts.level] as keyof typeof view;
  return { [key]: view[key] };
}

function named(a: Assessment, names: Names): NamedAssessment {
  const d = describeAssessment(a, names);
  return {
    assessment: a,
    name: d.topic?.name ?? d.subcategory?.name ?? d.category?.name ?? "",
    categorySlug: d.category?.slug ?? null,
    subcategorySlug: d.subcategory?.slug ?? null,
  };
}

/** The personalised weakness report and the learning profile summary. */
export async function getLearningProfile(userId: string, opts: { locale: LocaleCode }) {
  const now = new Date();
  const cfg = getLearningConfig();
  const [rows, lookup] = await Promise.all([loadProfileRows(userId), loadSubcategoryLookup(opts.locale)]);
  const names = namesFromLookup(lookup);
  return buildProfileResponse(rows.map((r) => assess(r, now, cfg)), names, cfg);
}

export function buildProfileResponse(assessments: Assessment[], names: Names, cfg: LearningConfig) {
  const report = buildWeaknessReport(assessments, cfg);
  const d = (list: Assessment[], limit = 10) =>
    list.slice(0, limit).map((a) => describeAssessment(a, names));
  const categories = assessments.filter((a) => a.row.level === "CATEGORY" && a.row.state.attempts > 0);
  const totalAttempts = categories.reduce((n, a) => n + a.row.state.attempts, 0);

  return {
    overall: {
      mastery: totalAttempts
        ? round1((categories.reduce((n, a) => n + a.mastery * a.row.state.attempts, 0) / totalAttempts) * 100)
        : null,
      gradedAnswers: totalAttempts,
      practicedSubjects: assessments.filter((a) => a.row.level === "SUBCATEGORY" && a.row.state.attempts > 0).length,
      practicedTopics: assessments.filter((a) => a.row.level === "TOPIC" && a.row.state.attempts > 0).length,
      insufficientData: report.insufficientData,
    },
    weaknessReport: {
      priorityAreas: d(report.priorityAreas),
      weakCategories: d(report.weakCategories),
      weakSubcategories: d(report.weakSubcategories),
      weakTopics: d(report.weakTopics),
      frequentlyMisunderstood: d(report.frequentlyMisunderstood),
      declining: d(report.declining),
      needsRevision: d(report.needsRevision),
      difficultyGaps: d(report.difficultyGaps),
      strongest: d(report.strongest, 5),
    },
    settings: { weights: cfg.weights, minAttemptsForWeakness: cfg.weakness.minAttempts },
  };
}

/** Extra fields merged into GET /progress/revision (the existing counts are untouched). */
export async function getAdaptiveRevisionInfo(userId: string, opts: { locale: LocaleCode }) {
  const now = new Date();
  const cfg = getLearningConfig();
  const [rows, lookup] = await Promise.all([loadProfileRows(userId), loadSubcategoryLookup(opts.locale)]);
  const names = namesFromLookup(lookup);
  const report = buildWeaknessReport(rows.map((r) => assess(r, now, cfg)), cfg);
  return {
    dueTopics: report.needsRevision.slice(0, 10).map((a) => describeAssessment(a, names)),
    dueTopicsCount: report.needsRevision.length,
    adaptiveSession: { endpoint: "POST /api/exams/generate?strategy=adaptive", sizes: [10, 25, 50, 100] },
  };
}

// ----------------------------------------------------------------- analytics

export type AnalyticsDb = ReplayDb & Pick<LearningDb, "userTopicMastery">;

/**
 * Mastery by category at each checkpoint, by replaying graded answers through the same
 * model (no snapshot table to keep in sync). Replay starts from the oldest answer kept.
 */
export function masteryOverTime(
  answers: readonly GradedAnswer[],
  metas: Parameters<typeof applyAnswers>[2],
  checkpoints: readonly { date: string; at: Date }[],
  categorySlugById: ReadonlyMap<string, string>,
  cfg: LearningConfig,
) {
  const sorted = [...answers].sort((a, b) => a.at.getTime() - b.at.getTime());
  const states: ScopeStates = new Map();
  let cursor = 0;
  return checkpoints.map(({ date, at }) => {
    const slice: GradedAnswer[] = [];
    while (cursor < sorted.length && sorted[cursor].at <= at) slice.push(sorted[cursor++]);
    applyAnswers(states, slice, metas, cfg, { levels: new Set(["CATEGORY"]) });

    const byCategory: Record<string, number> = {};
    let weighted = 0;
    let attempts = 0;
    for (const { ref, state } of states.values()) {
      const slug = categorySlugById.get(ref.categoryId);
      if (!slug || state.attempts === 0) continue;
      const m = effectiveMastery(state, at, cfg);
      byCategory[slug] = round1(m * 100);
      weighted += m * state.attempts;
      attempts += state.attempts;
    }
    return { date, overall: attempts ? round1((weighted / attempts) * 100) : null, byCategory };
  });
}

export async function getLearningAnalytics(
  userId: string,
  opts: { days: number; locale: LocaleCode; timezone: string },
  db: AnalyticsDb = prisma as unknown as AnalyticsDb,
) {
  const now = new Date();
  const cfg = getLearningConfig();
  const [rows, lookup, statistics, replayRows] = await Promise.all([
    loadProfileRows(userId, db),
    loadSubcategoryLookup(opts.locale),
    getStatistics(userId, opts),
    db.userAnswer.findMany({
      where: { userId, isCorrect: { not: null } },
      orderBy: { answeredAt: "desc" },
      take: MAX_REPLAY_ANSWERS,
      select: replayAnswerSelect,
    }) as Promise<ReplayAnswerRow[]>,
  ]);
  const names = namesFromLookup(lookup);
  const assessments = rows.map((r) => assess(r, now, cfg));
  const report = buildWeaknessReport(assessments, cfg);
  const profile = buildProfileResponse(assessments, names, cfg);

  // ---- answers: improvement over time and accuracy by difficulty (one replay)
  const answers = replayRows
    .reverse()
    .map(toGradedAnswer)
    .filter((a): a is GradedAnswer => a !== null);
  const metas = await loadQuestionMetas(db, answers.map((a) => a.questionId));

  const today = dayKey(now, opts.timezone);
  const step = opts.days <= 7 ? 1 : opts.days <= 30 ? 3 : 7;
  const keys = lastDayKeys(today, opts.days);
  const checkpoints = keys
    .filter((_, i) => (keys.length - 1 - i) % step === 0)
    .map((date) => ({ date, at: new Date(`${date}T23:59:59.999Z`) }));
  const categorySlugById = new Map<string, string>();
  for (const info of lookup.values()) categorySlugById.set(info.categoryId, info.categorySlug);
  const improvement = masteryOverTime(answers, metas, checkpoints, categorySlugById, cfg);

  const since = now.getTime() - opts.days * DAY_MS;
  const byDifficulty = { easy: { attempts: 0, correct: 0 }, medium: { attempts: 0, correct: 0 }, hard: { attempts: 0, correct: 0 } };
  for (const a of answers) {
    if (a.at.getTime() < since) continue;
    const meta = metas.get(a.questionId);
    if (!meta) continue;
    const bucket = byDifficulty[fromDbDifficulty(meta.difficulty)];
    bucket.attempts++;
    if (a.correct) bucket.correct++;
  }

  // ---- consistency, from the existing statistics series
  const activeDaysKeys = statistics.series.filter((d) => d.answered > 0).map((d) => d.date);
  const streaks = computeStreaks(activeDaysKeys, today);
  const consistency = {
    activeDays: activeDaysKeys.length,
    totalDays: statistics.series.length,
    activeRatio: statistics.series.length ? round1((activeDaysKeys.length / statistics.series.length) * 100) : 0,
    currentStreak: streaks.current,
    longestStreakInWindow: streaks.longest,
  };

  const topicRows = assessments.filter((a) => a.row.level === "TOPIC" && a.status !== "insufficient_data");
  const describe = (list: Assessment[], n: number) => list.slice(0, n).map((a) => describeAssessment(a, names));

  return {
    days: opts.days,
    overall: profile.overall,
    masteryByCategory: describe(
      assessments.filter((a) => a.row.level === "CATEGORY" && a.row.state.attempts > 0).sort((a, b) => a.mastery - b.mastery),
      50,
    ),
    masteryBySubcategory: describe(
      assessments.filter((a) => a.row.level === "SUBCATEGORY" && a.row.state.attempts > 0).sort((a, b) => a.mastery - b.mastery),
      200,
    ),
    weakestTopics: describe([...topicRows].sort((a, b) => a.mastery - b.mastery), 5),
    strongestTopics: describe([...topicRows].sort((a, b) => b.mastery - a.mastery), 5),
    improvementOverTime: improvement,
    accuracyByDifficulty: Object.fromEntries(
      Object.entries(byDifficulty).map(([k, v]) => [
        k,
        { ...v, accuracy: v.attempts ? round1((v.correct / v.attempts) * 100) : null },
      ]),
    ),
    questionsOverTime: statistics.series,
    topicsRequiringRevision: describe(report.needsRevision, 10),
    consistency,
    recommendations: buildInsights(
      {
        hasData: assessments.some((a) => a.row.state.attempts > 0),
        priorityAreas: report.priorityAreas.map((a) => named(a, names)),
        declining: report.declining.map((a) => named(a, names)),
        needsRevision: report.needsRevision.map((a) => named(a, names)),
        difficultyGaps: report.difficultyGaps.map((a) => named(a, names)),
        consistency,
      },
      opts.locale,
    ),
  };
}

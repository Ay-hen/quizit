import { prisma } from "../../config/prisma.js";
import { subcategoryWhere } from "../../lib/question-filters.js";
import { loadSubcategoryLookup, type SubcategoryInfo } from "../../lib/taxonomy-lookup.js";
import type { LocaleCode } from "../../lib/i18n.js";
import {
  publicQuestionSelect,
  toPublicQuestion,
  type PublicQuestionRow,
} from "../questions/public-question.js";
import { getLearningConfig, type LearningConfig } from "./learning.config.js";
import {
  recordToProfileRow,
  type MasteryRecord,
  type QuestionMeta,
} from "./learning-profile.service.js";
import { assess, type Assessment, type ProfileRow } from "./weakness.js";
import { buildContext, rankCandidates, type Candidate } from "./ranking.js";
import { buildSession, type MixSignals, type SessionPlan } from "./session-mix.js";
import { renderReason } from "./reasons.js";
import { deriveTopics } from "./topics.js";

// ------------------------------------------------------------------ db shape

export type CandidateRow = QuestionMeta & {
  code: string;
  source: "ORIGINAL" | "PAST_EXAM";
  examYear: number | null;
};

export type ProgressRow = {
  questionId: string;
  timesSeen: number;
  timesCorrect: number;
  lastAnsweredAt: Date | null;
  lastWasCorrect: boolean | null;
  inMistakes: boolean;
};

/** What the engine reads. Tests pass a fake; production passes Prisma. */
export type RecommendationDb = {
  question: { findMany: (args: unknown) => Promise<any[]> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  userProgress: { findMany: (args: unknown) => Promise<ProgressRow[]> };
  userTopicMastery: { findMany: (args: unknown) => Promise<MasteryRecord[]> };
  category: Pick<typeof prisma, "category">["category"];
};

export type RecommendationInputs = {
  candidates: Candidate[];
  rows: ProfileRow[];
  lookup: Map<string, SubcategoryInfo>;
};

export type RecommendationFilters = {
  category?: string;
  subcategory?: string;
  locale: LocaleCode;
};

// ------------------------------------------------------------------- loading

/** Three queries: eligible questions, what the user did with them, the profile. */
export async function loadRecommendationInputs(
  db: RecommendationDb,
  userId: string,
  filters: RecommendationFilters,
): Promise<RecommendationInputs> {
  const [questions, progress, records, lookup] = await Promise.all([
    db.question.findMany({
      where: {
        isActive: true,
        subcategory: subcategoryWhere(filters.category, filters.subcategory),
      },
      select: {
        id: true,
        code: true,
        difficulty: true,
        source: true,
        examYear: true,
        tags: true,
        subcategoryId: true,
        subcategory: { select: { slug: true, categoryId: true, category: { select: { slug: true } } } },
      },
    }) as Promise<CandidateRow[]>,
    db.userProgress.findMany({
      where: { userId, timesSeen: { gt: 0 } },
      select: {
        questionId: true,
        timesSeen: true,
        timesCorrect: true,
        lastAnsweredAt: true,
        lastWasCorrect: true,
        inMistakes: true,
      },
    }),
    db.userTopicMastery.findMany({ where: { userId } }),
    loadSubcategoryLookup(filters.locale, db),
  ]);

  const progressById = new Map(progress.map((p) => [p.questionId, p]));
  const candidates: Candidate[] = questions.map((q) => {
    const p = progressById.get(q.id);
    return {
      id: q.id,
      code: q.code,
      difficulty: q.difficulty,
      source: q.source,
      examYear: q.examYear,
      categoryId: q.subcategory.categoryId,
      categorySlug: q.subcategory.category.slug,
      subcategoryId: q.subcategoryId,
      subcategorySlug: q.subcategory.slug,
      subcategoryName: lookup.get(q.subcategoryId)?.subcategoryName ?? q.subcategory.slug,
      topics: deriveTopics(q.tags, q.subcategory.slug, q.subcategory.category.slug),
      progress: p
        ? {
            timesSeen: p.timesSeen,
            timesCorrect: p.timesCorrect,
            lastAnsweredAt: p.lastAnsweredAt,
            lastWasCorrect: p.lastWasCorrect,
            inMistakes: p.inMistakes,
          }
        : null,
    };
  });

  return { candidates, rows: records.map(recordToProfileRow), lookup };
}

// ------------------------------------------------------------------ planning

export type PlanOptions = {
  count: number;
  now?: Date;
  random?: () => number;
  excludeIds?: Iterable<string>;
  cfg?: LearningConfig;
};

export type PlannedSession = SessionPlan & { signals: MixSignals; assessments: Assessment[] };

/** Pure: ranks the candidates for this user and builds the session. */
export function planSession(inputs: RecommendationInputs, opts: PlanOptions): PlannedSession {
  const cfg = opts.cfg ?? getLearningConfig();
  const now = opts.now ?? new Date();
  const excluded = new Set(opts.excludeIds ?? []);

  const assessments = inputs.rows.map((row) => assess(row, now, cfg));
  const ctx = buildContext(assessments, now, cfg);
  const ranked = rankCandidates(
    inputs.candidates.filter((c) => !excluded.has(c.id)),
    ctx,
  );

  const practiced = assessments.filter((a) => a.row.level !== "CATEGORY" && a.row.state.attempts > 0);
  const leafLevel = practiced.some((a) => a.row.level === "TOPIC") ? "TOPIC" : "SUBCATEGORY";
  const leaves = practiced.filter((a) => a.row.level === leafLevel);
  const subjectsWithQuestions = new Set(inputs.candidates.map((c) => c.subcategoryId));

  const signals: MixSignals = {
    // Legacy users (answers recorded before the profile existed) still have per-question
    // progress: they are not new users.
    hasHistory:
      ctx.practicedSubcategories.size > 0 || inputs.candidates.some((c) => c.progress !== null),
    hasWeak: ranked.some((s) => s.bucket === "weak"),
    hasDue: ranked.some((s) => s.bucket === "spaced"),
    weakShare: leaves.length ? leaves.filter((a) => a.status === "weak").length / leaves.length : 0,
    coverage: subjectsWithQuestions.size
      ? [...ctx.practicedSubcategories].filter((id) => subjectsWithQuestions.has(id)).length /
        subjectsWithQuestions.size
      : 0,
  };

  const plan = buildSession(ranked, opts.count, signals, cfg, {
    random: opts.random,
    excludeIds: excluded,
  });
  return { ...plan, signals, assessments };
}

// -------------------------------------------------------------- presentation

export type RecommendationReason = {
  code: string;
  text: string;
  params: Record<string, string | number>;
};

/** Reason + strategy, JSON-safe. Stored on the attempt question and sent to the client. */
export function reasonPayload(
  item: PlannedSession["items"][number],
  locale: LocaleCode,
): { bucket: string; reason: RecommendationReason; source: string; examYear: number | null } {
  const params = JSON.parse(JSON.stringify(item.reason.params)) as Record<string, string | number>;
  return {
    bucket: item.bucket,
    reason: { code: item.reason.code, text: renderReason(item.reason, locale), params },
    source: item.candidate.source === "PAST_EXAM" ? "past_exam" : "original",
    examYear: item.candidate.examYear,
  };
}

/**
 * Smart Feed / "Pour vous": a read-only preview of the next questions for this user.
 * Questions are shown WITHOUT answers or explanations (same safe shape as the question
 * bank). To answer them, start an adaptive session (`POST /exams/generate?strategy=adaptive`).
 */
export async function recommend(
  userId: string,
  opts: PlanOptions & RecommendationFilters,
  db: RecommendationDb = prisma as unknown as RecommendationDb,
) {
  const inputs = await loadRecommendationInputs(db, userId, opts);
  const plan = planSession(inputs, opts);

  const ids = plan.items.map((i) => i.candidate.id);
  const rows =
    ids.length === 0
      ? []
      : ((await db.question.findMany({
          where: { id: { in: ids } },
          select: publicQuestionSelect(opts.locale),
        })) as PublicQuestionRow[]);
  const byId = new Map(rows.map((r) => [r.id, r]));

  return {
    items: plan.items.flatMap((item) => {
      const row = byId.get(item.candidate.id);
      if (!row) return [];
      const payload = reasonPayload(item, opts.locale);
      return [
        {
          question: toPublicQuestion(row, opts.locale),
          ...payload,
          score: {
            priority: round3(item.priority),
            factors: {
              weakness: round3(item.factors.weakness),
              revision: round3(item.factors.revision),
              novelty: round3(item.factors.novelty),
              relevance: round3(item.factors.relevance),
            },
            difficultyFit: round3(item.modifiers.difficultyFit),
          },
        },
      ];
    }),
    mix: { requested: plan.requested, actual: plan.actual },
    weights: (opts.cfg ?? getLearningConfig()).weights,
    personalized: plan.signals.hasHistory,
  };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

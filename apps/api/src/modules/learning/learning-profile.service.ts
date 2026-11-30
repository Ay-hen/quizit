import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { fromDbDifficulty } from "../../lib/difficulty.js";
import type { SubcategoryInfo } from "../../lib/taxonomy-lookup.js";
import { getLearningConfig, type LearningConfig } from "./learning.config.js";
import { DEFAULT_MODEL, type MasteryModel } from "./mastery.js";
import { applyObservation, emptyState, type Difficulty, type MasteryState } from "./learning-state.js";
import { deriveTopics, scopesForQuestion, topicLabel, type ScopeLevel, type ScopeRef } from "./topics.js";
import type { Assessment, ProfileRow } from "./weakness.js";

// ------------------------------------------------------------------ db shapes

/** The slice of Prisma this module uses; tests pass a hand-made fake. */
export type LearningDb = {
  $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  question: { findMany: (args: unknown) => Promise<QuestionMeta[]> };
  userTopicMastery: {
    findMany: (args: unknown) => Promise<MasteryRecord[]>;
    upsert: (args: unknown) => Promise<unknown>;
    deleteMany?: (args: unknown) => Promise<unknown>;
    createMany?: (args: unknown) => Promise<unknown>;
  };
};

export type QuestionMeta = {
  id: string;
  difficulty: Difficulty;
  tags: string[];
  subcategoryId: string;
  subcategory: { slug: string; categoryId: string; category: { slug: string } };
};

/** A UserTopicMastery row as stored. */
export type MasteryRecord = {
  scope: ScopeLevel;
  scopeKey: string;
  categoryId: string;
  subcategoryId: string | null;
  topic: string | null;
  model: string;
  mastery: number;
  attempts: number;
  correct: number;
  consecutiveCorrect: number;
  recentOutcomes: string;
  easyAttempts: number;
  easyCorrect: number;
  mediumAttempts: number;
  mediumCorrect: number;
  hardAttempts: number;
  hardCorrect: number;
  difficultyLevel: number;
  timedAttempts: number;
  responseTimeSeconds: number;
  lastPracticedAt: Date | null;
  reviewStage: number;
  stageChangedAt: Date | null;
  nextReviewAt: Date | null;
};

export const questionMetaSelect = {
  id: true,
  difficulty: true,
  tags: true,
  subcategoryId: true,
  subcategory: { select: { slug: true, categoryId: true, category: { select: { slug: true } } } },
} as const;

// ------------------------------------------------------------------- mapping

export function recordToState(r: MasteryRecord): MasteryState {
  return {
    mastery: r.mastery,
    attempts: r.attempts,
    correct: r.correct,
    consecutiveCorrect: r.consecutiveCorrect,
    recentOutcomes: r.recentOutcomes,
    byDifficulty: {
      EASY: { attempts: r.easyAttempts, correct: r.easyCorrect },
      MEDIUM: { attempts: r.mediumAttempts, correct: r.mediumCorrect },
      HARD: { attempts: r.hardAttempts, correct: r.hardCorrect },
    },
    difficultyLevel: r.difficultyLevel,
    timedAttempts: r.timedAttempts,
    responseTimeSeconds: r.responseTimeSeconds,
    lastPracticedAt: r.lastPracticedAt,
    reviewStage: r.reviewStage,
    stageChangedAt: r.stageChangedAt,
    nextReviewAt: r.nextReviewAt,
  };
}

export function stateToData(s: MasteryState, model: string) {
  return {
    model,
    mastery: s.mastery,
    attempts: s.attempts,
    correct: s.correct,
    consecutiveCorrect: s.consecutiveCorrect,
    recentOutcomes: s.recentOutcomes,
    easyAttempts: s.byDifficulty.EASY.attempts,
    easyCorrect: s.byDifficulty.EASY.correct,
    mediumAttempts: s.byDifficulty.MEDIUM.attempts,
    mediumCorrect: s.byDifficulty.MEDIUM.correct,
    hardAttempts: s.byDifficulty.HARD.attempts,
    hardCorrect: s.byDifficulty.HARD.correct,
    difficultyLevel: s.difficultyLevel,
    timedAttempts: s.timedAttempts,
    responseTimeSeconds: s.responseTimeSeconds,
    lastPracticedAt: s.lastPracticedAt,
    reviewStage: s.reviewStage,
    stageChangedAt: s.stageChangedAt,
    nextReviewAt: s.nextReviewAt,
  };
}

export const recordToProfileRow = (r: MasteryRecord): ProfileRow => ({
  level: r.scope,
  key: r.scopeKey,
  categoryId: r.categoryId,
  subcategoryId: r.subcategoryId,
  topic: r.topic,
  state: recordToState(r),
});

export function scopesForMeta(meta: QuestionMeta): ScopeRef[] {
  return scopesForQuestion({
    categoryId: meta.subcategory.categoryId,
    subcategoryId: meta.subcategoryId,
    topics: deriveTopics(meta.tags, meta.subcategory.slug, meta.subcategory.category.slug),
  });
}

// ---------------------------------------------------------------------- core

/** One graded answer, as the engine sees it. */
export type GradedAnswer = {
  questionId: string;
  correct: boolean;
  at: Date;
  /** Only pass this for answers whose timing is trustworthy (immediate correction). */
  responseSeconds?: number | null;
};

export type ScopeStates = Map<string, { ref: ScopeRef; state: MasteryState }>;

/**
 * Pure core shared by live recording, the rebuild script and analytics replay:
 * applies answers in chronological order to the given states (mutating the map), and
 * returns the keys that changed. Answers whose question is unknown are skipped.
 */
export function applyAnswers(
  states: ScopeStates,
  answers: readonly GradedAnswer[],
  metaById: ReadonlyMap<string, QuestionMeta>,
  cfg: LearningConfig,
  opts: { model?: MasteryModel; levels?: ReadonlySet<ScopeLevel> } = {},
): Set<string> {
  const touched = new Set<string>();
  const ordered = answers
    .map((answer, index) => ({ answer, index }))
    .sort((a, b) => a.answer.at.getTime() - b.answer.at.getTime() || a.index - b.index);

  for (const { answer } of ordered) {
    const meta = metaById.get(answer.questionId);
    if (!meta) continue;
    for (const ref of scopesForMeta(meta)) {
      if (opts.levels && !opts.levels.has(ref.level)) continue;
      const entry = states.get(ref.key) ?? { ref, state: emptyState(cfg) };
      entry.state = applyObservation(
        entry.state,
        {
          correct: answer.correct,
          difficulty: meta.difficulty,
          at: answer.at,
          responseSeconds: answer.responseSeconds,
        },
        cfg,
        opts.model,
      );
      states.set(ref.key, entry);
      touched.add(ref.key);
    }
  }
  return touched;
}

/**
 * Records graded answers in the learning profile. MUST be called with the same
 * transaction that marks the answers as graded, and only from the two places where an
 * answer becomes graded exactly once:
 *  - immediate correction: when the answer is created (a second try is refused);
 *  - correction after submission: when the attempt is closed (only one request wins).
 * That is what guarantees an answer is never counted twice.
 */
export async function recordGradedAnswers(
  tx: Prisma.TransactionClient | LearningDb,
  userId: string,
  answers: readonly GradedAnswer[],
  cfg: LearningConfig = getLearningConfig(),
  model: MasteryModel = DEFAULT_MODEL,
): Promise<void> {
  if (answers.length === 0) return;
  const db = tx as unknown as LearningDb;

  // Serialise profile updates of one user: two answers sent at once must not overwrite
  // each other's read-modify-write of the same topic row.
  // The lock function returns void, which Prisma cannot deserialize, so cast the column to text.
  await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`learning:${userId}`}))::text AS locked`;

  const questionIds = [...new Set(answers.map((a) => a.questionId))];
  const metas = await db.question.findMany({
    where: { id: { in: questionIds } },
    select: questionMetaSelect,
  });
  const metaById = new Map(metas.map((m) => [m.id, m]));

  const keys = new Set<string>();
  for (const meta of metas) for (const ref of scopesForMeta(meta)) keys.add(ref.key);

  const existing = await db.userTopicMastery.findMany({
    where: { userId, scopeKey: { in: [...keys] } },
  });
  const states: ScopeStates = new Map();
  for (const record of existing) {
    states.set(record.scopeKey, {
      ref: {
        level: record.scope,
        key: record.scopeKey,
        categoryId: record.categoryId,
        subcategoryId: record.subcategoryId,
        topic: record.topic,
      },
      state: recordToState(record),
    });
  }

  const touched = applyAnswers(states, answers, metaById, cfg, { model });

  for (const key of touched) {
    const { ref, state } = states.get(key)!;
    const data = stateToData(state, model.id);
    await db.userTopicMastery.upsert({
      where: { userId_scopeKey: { userId, scopeKey: key } },
      create: {
        userId,
        scope: ref.level,
        scopeKey: ref.key,
        categoryId: ref.categoryId,
        subcategoryId: ref.subcategoryId,
        topic: ref.topic,
        ...data,
      },
      update: data,
    });
  }
}

// ---------------------------------------------------------------------- read

export async function loadProfileRows(
  userId: string,
  db: Pick<LearningDb, "userTopicMastery"> = prisma as unknown as LearningDb,
): Promise<ProfileRow[]> {
  const records = await db.userTopicMastery.findMany({ where: { userId } });
  return records.map(recordToProfileRow);
}

// ---------------------------------------------------------------------- view

const round1 = (v: number) => Math.round(v * 10) / 10;
const pct = (v: number | null) => (v === null ? null : round1(v * 100));
const LEVEL_NAMES = ["easy", "medium", "hard"] as const;

export type Names = {
  subcategory: ReadonlyMap<string, SubcategoryInfo>;
  category: ReadonlyMap<string, { slug: string; name: string }>;
};

export function namesFromLookup(lookup: ReadonlyMap<string, SubcategoryInfo>): Names {
  const category = new Map<string, { slug: string; name: string }>();
  for (const info of lookup.values()) {
    category.set(info.categoryId, { slug: info.categorySlug, name: info.categoryName });
  }
  return { subcategory: lookup, category };
}

/** One profile row as the API returns it. Mastery is 0-100; nothing here reveals answers. */
export function describeAssessment(a: Assessment, names: Names) {
  const s = a.row.state;
  const category = names.category.get(a.row.categoryId);
  const sub = a.row.subcategoryId ? names.subcategory.get(a.row.subcategoryId) : undefined;
  const ratio = (c: number, n: number) => (n > 0 ? round1((c / n) * 100) : null);
  return {
    level: a.row.level.toLowerCase() as "category" | "subcategory" | "topic",
    category: category ?? null,
    subcategory: sub ? { slug: sub.subcategorySlug, name: sub.subcategoryName } : null,
    topic: a.row.topic ? { key: a.row.topic, name: topicLabel(a.row.topic) } : null,
    mastery: round1(a.mastery * 100),
    confidence: Math.round(a.confidence * 100) / 100,
    status: a.status,
    attempts: s.attempts,
    correct: s.correct,
    incorrect: s.attempts - s.correct,
    accuracy: pct(a.accuracy),
    recentAccuracy: pct(a.recentAccuracy),
    consecutiveCorrect: s.consecutiveCorrect,
    avgResponseSeconds: a.avgResponseSeconds === null ? null : round1(a.avgResponseSeconds),
    lastPracticedAt: s.lastPracticedAt,
    nextReviewAt: s.nextReviewAt,
    due: a.due,
    difficulty: {
      target: LEVEL_NAMES[a.plan.targetLevel],
      handled: a.handledDifficulty ? fromDbDifficulty(a.handledDifficulty) : null,
      pattern: a.plan.pattern,
      byDifficulty: {
        easy: { attempts: s.byDifficulty.EASY.attempts, accuracy: ratio(s.byDifficulty.EASY.correct, s.byDifficulty.EASY.attempts) },
        medium: { attempts: s.byDifficulty.MEDIUM.attempts, accuracy: ratio(s.byDifficulty.MEDIUM.correct, s.byDifficulty.MEDIUM.attempts) },
        hard: { attempts: s.byDifficulty.HARD.attempts, accuracy: ratio(s.byDifficulty.HARD.correct, s.byDifficulty.HARD.attempts) },
      },
    },
    flags: a.flags,
  };
}

import { getLearningConfig, type LearningConfig } from "./learning.config.js";
import { DEFAULT_MODEL, type MasteryModel } from "./mastery.js";
import {
  applyAnswers,
  questionMetaSelect,
  stateToData,
  type GradedAnswer,
  type QuestionMeta,
  type ScopeStates,
} from "./learning-profile.service.js";

/** The slice of Prisma used to replay history (tests pass a fake). */
export type ReplayDb = {
  userAnswer: { findMany: (args: unknown) => Promise<ReplayAnswerRow[]> };
  question: { findMany: (args: unknown) => Promise<QuestionMeta[]> };
};

export type ReplayAnswerRow = {
  questionId: string;
  isCorrect: boolean | null;
  answeredAt: Date;
  timeSpentSeconds: number | null;
  attempt: { correctionMode: "IMMEDIATE" | "AFTER_SUBMISSION"; submittedAt: Date | null };
};

/**
 * Graded answers in the moment they were graded. After-submission answers are graded at
 * submit time; immediate ones when answered. Timing is trusted in immediate mode only.
 */
export function toGradedAnswer(row: ReplayAnswerRow): GradedAnswer | null {
  if (row.isCorrect === null) return null;
  const immediate = row.attempt.correctionMode === "IMMEDIATE";
  return {
    questionId: row.questionId,
    correct: row.isCorrect,
    at: immediate ? row.answeredAt : (row.attempt.submittedAt ?? row.answeredAt),
    responseSeconds: immediate ? row.timeSpentSeconds : null,
  };
}

export const replayAnswerSelect = {
  questionId: true,
  isCorrect: true,
  answeredAt: true,
  timeSpentSeconds: true,
  attempt: { select: { correctionMode: true, submittedAt: true } },
} as const;

/** Loads the metadata of the questions in `answers`, in chunks. */
export async function loadQuestionMetas(
  db: Pick<ReplayDb, "question">,
  questionIds: readonly string[],
): Promise<Map<string, QuestionMeta>> {
  const out = new Map<string, QuestionMeta>();
  const unique = [...new Set(questionIds)];
  for (let i = 0; i < unique.length; i += 1000) {
    const metas = await db.question.findMany({
      where: { id: { in: unique.slice(i, i + 1000) } },
      select: questionMetaSelect,
    });
    for (const m of metas) out.set(m.id, m);
  }
  return out;
}

/** Replays a user's whole graded history into fresh states. */
export async function replayHistory(
  db: ReplayDb,
  userId: string,
  cfg: LearningConfig = getLearningConfig(),
  model: MasteryModel = DEFAULT_MODEL,
): Promise<ScopeStates> {
  const rows = await db.userAnswer.findMany({
    where: { userId, isCorrect: { not: null } },
    orderBy: { answeredAt: "asc" },
    select: replayAnswerSelect,
  });
  const answers = rows.map(toGradedAnswer).filter((a): a is GradedAnswer => a !== null);
  const metas = await loadQuestionMetas(db, answers.map((a) => a.questionId));
  const states: ScopeStates = new Map();
  applyAnswers(states, answers, metas, cfg, { model });
  return states;
}

export type RebuildDb = ReplayDb & {
  userTopicMastery: {
    deleteMany: (args: unknown) => Promise<unknown>;
    createMany: (args: unknown) => Promise<unknown>;
  };
  $transaction: <T>(fn: (tx: RebuildDb) => Promise<T>) => Promise<T>;
};

/**
 * Rebuilds one user's learning profile from UserAnswer (the source of truth). Idempotent:
 * the old rows are replaced, so running it twice gives the same result. Use it after the
 * migration for existing users, and after changing the mastery model.
 */
export async function rebuildProfile(
  db: RebuildDb,
  userId: string,
  cfg: LearningConfig = getLearningConfig(),
  model: MasteryModel = DEFAULT_MODEL,
): Promise<{ rows: number }> {
  const states = await replayHistory(db, userId, cfg, model);
  const data = [...states.values()].map(({ ref, state }) => ({
    userId,
    scope: ref.level,
    scopeKey: ref.key,
    categoryId: ref.categoryId,
    subcategoryId: ref.subcategoryId,
    topic: ref.topic,
    ...stateToData(state, model.id),
  }));
  await db.$transaction(async (tx) => {
    await tx.userTopicMastery.deleteMany({ where: { userId } });
    if (data.length > 0) await tx.userTopicMastery.createMany({ data });
  });
  return { rows: data.length };
}

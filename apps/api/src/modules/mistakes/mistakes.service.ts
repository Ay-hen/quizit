import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { toDbDifficulty, type ApiDifficulty } from "../../lib/difficulty.js";
import { pickTranslation, type LocaleCode } from "../../lib/i18n.js";
import { pageMeta } from "../../lib/pagination.js";
import { subcategoryWhere } from "../../lib/question-filters.js";
import { createAttempt } from "../exams/exams.service.js";
import { publicQuestionSelect, toPublicQuestion } from "../questions/public-question.js";

type Filters = { category?: string; subcategory?: string; difficulty?: ApiDifficulty };

function mistakesWhere(userId: string, filters: Filters): Prisma.UserProgressWhereInput {
  return {
    userId,
    inMistakes: true,
    question: {
      isActive: true,
      subcategory: subcategoryWhere(filters.category, filters.subcategory),
      ...(filters.difficulty ? { difficulty: toDbDifficulty(filters.difficulty) } : {}),
    },
  };
}

/**
 * The notebook. By default questions come without answers, so they can be retried.
 * With `reveal`, the correct option and the explanation are added: a question only
 * lands here after the user answered it and saw the correction, so nothing new is exposed.
 */
export async function listMistakes(
  userId: string,
  query: Filters & { locale: LocaleCode; page: number; pageSize: number; reveal: boolean },
) {
  const where = mistakesWhere(userId, query);

  const [rows, total] = await Promise.all([
    prisma.userProgress.findMany({
      where,
      orderBy: { lastAnsweredAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        timesSeen: true,
        timesCorrect: true,
        lastAnsweredAt: true,
        lastWasCorrect: true,
        question: { select: publicQuestionSelect(query.locale) },
      },
    }),
    prisma.userProgress.count({ where }),
  ]);

  const reveals = new Map<string, { correctOptionId: string | null; explanation: string }>();
  if (query.reveal && rows.length > 0) {
    const details = await prisma.question.findMany({
      where: { id: { in: rows.map((row) => row.question.id) } },
      select: {
        id: true,
        options: { where: { isCorrect: true }, select: { id: true } },
        translations: {
          where: { locale: { in: [query.locale, "fr"] as LocaleCode[] } },
          select: { locale: true, explanation: true },
        },
      },
    });
    for (const detail of details) {
      reveals.set(detail.id, {
        correctOptionId: detail.options[0]?.id ?? null,
        explanation: pickTranslation(detail.translations, query.locale)?.explanation ?? "",
      });
    }
  }

  return {
    items: rows.map((row) => ({
      ...toPublicQuestion(row.question, query.locale),
      history: {
        timesSeen: row.timesSeen,
        timesCorrect: row.timesCorrect,
        lastAnsweredAt: row.lastAnsweredAt,
        lastWasCorrect: row.lastWasCorrect,
      },
      ...(query.reveal ? { reveal: reveals.get(row.question.id) ?? null } : {}),
    })),
    ...pageMeta(query.page, query.pageSize, total),
  };
}

/** Starts a practice attempt made only of questions currently in the notebook. */
export async function retryMistakes(
  userId: string,
  input: Filters & {
    questionCount: number;
    locale: LocaleCode;
    correctionMode: "IMMEDIATE" | "AFTER_SUBMISSION";
    randomOrder: boolean;
    timeLimitMinutes?: number;
  },
) {
  return createAttempt(userId, {
    where: {
      isActive: true,
      progress: { some: { userId, inMistakes: true } },
      subcategory: subcategoryWhere(input.category, input.subcategory),
      ...(input.difficulty ? { difficulty: toDbDifficulty(input.difficulty) } : {}),
    },
    requested: input.questionCount,
    locale: input.locale,
    mode: "PRACTICE",
    correctionMode: input.correctionMode,
    difficulty: input.difficulty ? toDbDifficulty(input.difficulty) : null,
    randomOrder: input.randomOrder,
    timeLimitSeconds: input.timeLimitMinutes ? input.timeLimitMinutes * 60 : null,
    examId: null,
    filters: {
      source: "mistakes",
      category: input.category ?? null,
      subcategory: input.subcategory ?? null,
      difficulty: input.difficulty ?? null,
    },
    emptyMessage: "There are no mistakes to retry",
  });
}

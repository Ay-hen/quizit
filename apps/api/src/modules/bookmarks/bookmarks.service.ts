import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { pageMeta } from "../../lib/pagination.js";
import { subcategoryWhere } from "../../lib/question-filters.js";
import type { LocaleCode } from "../../lib/i18n.js";
import { publicQuestionSelect, toPublicQuestion } from "../questions/public-question.js";
import { questionWhere } from "../questions/questions.service.js";

export const MAX_BOOKMARKS = 1000;

async function resolveQuestionId(idOrCode: string): Promise<string> {
  const question = await prisma.question.findUnique({
    where: questionWhere(idOrCode),
    select: { id: true, isActive: true },
  });
  if (!question || !question.isActive) {
    throw new AppError(404, "QUESTION_NOT_FOUND", "Question not found");
  }
  return question.id;
}

/** Idempotent: bookmarking the same question twice is not an error. */
export async function addBookmark(userId: string, idOrCode: string) {
  const questionId = await resolveQuestionId(idOrCode);

  const existing = await prisma.bookmark.findUnique({
    where: { userId_questionId: { userId, questionId } },
    select: { id: true },
  });
  if (!existing) {
    const count = await prisma.bookmark.count({ where: { userId } });
    if (count >= MAX_BOOKMARKS) {
      throw new AppError(409, "BOOKMARK_LIMIT", `You can keep up to ${MAX_BOOKMARKS} bookmarks`);
    }
    await prisma.bookmark.upsert({
      where: { userId_questionId: { userId, questionId } },
      create: { userId, questionId },
      update: {},
    });
  }
  return { bookmarked: true as const, questionId };
}

export async function removeBookmark(userId: string, idOrCode: string) {
  const questionId = await resolveQuestionId(idOrCode);
  await prisma.bookmark.deleteMany({ where: { userId, questionId } });
}

export async function listBookmarks(
  userId: string,
  query: { locale: LocaleCode; page: number; pageSize: number; category?: string; subcategory?: string },
) {
  const where: Prisma.BookmarkWhereInput = {
    userId,
    question: { isActive: true, subcategory: subcategoryWhere(query.category, query.subcategory) },
  };

  const [rows, total] = await Promise.all([
    prisma.bookmark.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: { createdAt: true, question: { select: publicQuestionSelect(query.locale) } },
    }),
    prisma.bookmark.count({ where }),
  ]);

  return {
    // Same safe shape as the question bank: no correct answers, no explanations.
    items: rows.map((row) => ({
      ...toPublicQuestion(row.question, query.locale),
      bookmarkedAt: row.createdAt,
    })),
    ...pageMeta(query.page, query.pageSize, total),
  };
}

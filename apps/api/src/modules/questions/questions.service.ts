import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { difficultyQuerySchemaValues, toDbDifficulty } from "../../lib/difficulty.js";
import { isUuid, localeSchema, type LocaleCode } from "../../lib/i18n.js";
import { publicQuestionSelect, toPublicQuestion } from "./public-question.js";

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const listQuestionsQuery = z
  .object({
    q: z.string().trim().min(2).max(100).optional(),
    category: slug.optional(),
    subcategory: slug.optional(),
    difficulty: z.enum(difficultyQuerySchemaValues).optional(),
    tag: z.string().trim().toLowerCase().max(50).optional(),
    locale: localeSchema.default("fr"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine((value) => !value.subcategory || value.category, {
    message: "category is required when subcategory is set",
    path: ["category"],
  });

export type ListQuestionsQuery = z.infer<typeof listQuestionsQuery>;

export const reportSchema = z.object({
  reason: z.enum(["WRONG_ANSWER", "TYPO", "UNCLEAR", "DUPLICATE", "OTHER"]),
  comment: z.string().trim().max(1000).optional(),
});

export type ReportInput = z.infer<typeof reportSchema>;

export async function listQuestions(query: ListQuestionsQuery) {
  const { q, category, subcategory, difficulty, tag, locale, page, pageSize } = query;

  const where: Prisma.QuestionWhereInput = { isActive: true };
  if (difficulty) where.difficulty = toDbDifficulty(difficulty);
  if (tag) where.tags = { has: tag };
  if (category) {
    where.subcategory = { category: { slug: category }, ...(subcategory ? { slug: subcategory } : {}) };
  }
  if (q) {
    where.OR = [
      { translations: { some: { locale, text: { contains: q, mode: "insensitive" } } } },
      { tags: { has: q.toLowerCase() } },
    ];
  }

  const [rows, total] = await Promise.all([
    prisma.question.findMany({
      where,
      orderBy: { code: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: publicQuestionSelect(locale),
    }),
    prisma.question.count({ where }),
  ]);

  return {
    items: rows.map((row) => toPublicQuestion(row, locale)),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export function questionWhere(idOrCode: string): Prisma.QuestionWhereUniqueInput {
  return isUuid(idOrCode) ? { id: idOrCode } : { code: idOrCode.toUpperCase() };
}

export async function getQuestion(idOrCode: string, locale: LocaleCode) {
  const row = await prisma.question.findUnique({
    where: questionWhere(idOrCode),
    select: { ...publicQuestionSelect(locale), isActive: true },
  });
  if (!row || !row.isActive) throw new AppError(404, "QUESTION_NOT_FOUND", "Question not found");
  return toPublicQuestion(row, locale);
}

export async function reportQuestion(userId: string, idOrCode: string, input: ReportInput) {
  const [user, question] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { isDemo: true } }),
    prisma.question.findUnique({ where: questionWhere(idOrCode), select: { id: true } }),
  ]);

  if (!user) throw new AppError(401, "UNAUTHORIZED", "Account no longer exists");
  if (user.isDemo) {
    throw new AppError(403, "DEMO_READ_ONLY", "Reports are disabled in demo mode");
  }
  if (!question) throw new AppError(404, "QUESTION_NOT_FOUND", "Question not found");

  const existing = await prisma.reportedQuestion.findFirst({
    where: { userId, questionId: question.id, status: "OPEN" },
    select: { id: true },
  });
  if (existing) {
    throw new AppError(409, "ALREADY_REPORTED", "You already have an open report for this question");
  }

  const report = await prisma.reportedQuestion.create({
    data: {
      questionId: question.id,
      userId,
      reason: input.reason,
      comment: input.comment ?? null,
    },
    select: { id: true, reason: true, status: true, createdAt: true },
  });
  return report;
}

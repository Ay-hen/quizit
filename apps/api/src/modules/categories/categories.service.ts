import type { Difficulty } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { fromDbDifficulty } from "../../lib/difficulty.js";
import { isUuid, pickTranslation, type LocaleCode } from "../../lib/i18n.js";

type DifficultyCounts = { easy: number; medium: number; hard: number; total: number };

function emptyCounts(): DifficultyCounts {
  return { easy: 0, medium: 0, hard: 0, total: 0 };
}

function addCount(target: DifficultyCounts, difficulty: Difficulty, n: number) {
  if (difficulty === "EASY") target.easy += n;
  else if (difficulty === "MEDIUM") target.medium += n;
  else target.hard += n;
  target.total += n;
}

/** Active question counts per subcategory and difficulty: one grouped query for the whole bank. */
async function loadCounts(): Promise<Map<string, DifficultyCounts>> {
  const rows = await prisma.question.groupBy({
    by: ["subcategoryId", "difficulty"],
    where: { isActive: true },
    _count: { _all: true },
  });
  const counts = new Map<string, DifficultyCounts>();
  for (const row of rows) {
    const entry = counts.get(row.subcategoryId) ?? emptyCounts();
    addCount(entry, row.difficulty, row._count._all);
    counts.set(row.subcategoryId, entry);
  }
  return counts;
}

function sumCounts(ids: string[], counts: Map<string, DifficultyCounts>): DifficultyCounts {
  const total = emptyCounts();
  for (const id of ids) {
    const entry = counts.get(id);
    if (!entry) continue;
    total.easy += entry.easy;
    total.medium += entry.medium;
    total.hard += entry.hard;
    total.total += entry.total;
  }
  return total;
}

function availableFor(
  ids: string[],
  counts: Map<string, DifficultyCounts>,
  difficulty: Difficulty | null,
): number {
  const sum = sumCounts(ids, counts);
  if (difficulty === "EASY") return sum.easy;
  if (difficulty === "MEDIUM") return sum.medium;
  if (difficulty === "HARD") return sum.hard;
  return sum.total;
}

/** Number of distinct questions the user has answered at least once, per subcategory. */
async function loadAnswered(userId: string | undefined): Promise<Map<string, number> | null> {
  if (!userId) return null;
  const rows = await prisma.userProgress.findMany({
    where: { userId, timesSeen: { gt: 0 }, question: { isActive: true } },
    select: { question: { select: { subcategoryId: true } } },
  });
  const answered = new Map<string, number>();
  for (const row of rows) {
    const id = row.question.subcategoryId;
    answered.set(id, (answered.get(id) ?? 0) + 1);
  }
  return answered;
}

function answeredIn(ids: string[], answered: Map<string, number>): number {
  return ids.reduce((sum, id) => sum + (answered.get(id) ?? 0), 0);
}

function progressOf(answered: number, total: number) {
  return { answered, total, percent: total === 0 ? 0 : Math.round((answered / total) * 100) };
}

function difficultyOut(counts: DifficultyCounts) {
  return { easy: counts.easy, medium: counts.medium, hard: counts.hard };
}

export async function listCategories(locale: LocaleCode, userId?: string) {
  const [categories, counts, answered] = await Promise.all([
    prisma.category.findMany({
      orderBy: { sortOrder: "asc" },
      include: {
        translations: { where: { locale: { in: [locale, "fr"] } } },
        subcategories: { select: { id: true } },
      },
    }),
    loadCounts(),
    loadAnswered(userId),
  ]);

  return categories.map((category) => {
    const ids = category.subcategories.map((sub) => sub.id);
    const totals = sumCounts(ids, counts);
    const translation = pickTranslation(category.translations, locale);
    return {
      id: category.id,
      slug: category.slug,
      icon: category.icon,
      name: translation?.name ?? category.slug,
      description: translation?.description ?? "",
      subcategoryCount: ids.length,
      questionCount: totals.total,
      difficulty: difficultyOut(totals),
      ...(answered ? { progress: progressOf(answeredIn(ids, answered), totals.total) } : {}),
    };
  });
}

export async function getCategory(idOrSlug: string, locale: LocaleCode, userId?: string) {
  const translationFilter = { where: { locale: { in: [locale, "fr"] as LocaleCode[] } } };

  const category = await prisma.category.findFirst({
    where: isUuid(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug },
    include: {
      translations: translationFilter,
      subcategories: {
        orderBy: { sortOrder: "asc" },
        include: { translations: translationFilter },
      },
      exams: {
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        include: { translations: translationFilter, subcategories: { select: { id: true } } },
      },
    },
  });

  if (!category) throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found");

  const [counts, answered] = await Promise.all([loadCounts(), loadAnswered(userId)]);

  const subcategoryIds = category.subcategories.map((sub) => sub.id);
  const totals = sumCounts(subcategoryIds, counts);
  const translation = pickTranslation(category.translations, locale);

  return {
    id: category.id,
    slug: category.slug,
    icon: category.icon,
    name: translation?.name ?? category.slug,
    description: translation?.description ?? "",
    questionCount: totals.total,
    difficulty: difficultyOut(totals),
    ...(answered
      ? { progress: progressOf(answeredIn(subcategoryIds, answered), totals.total) }
      : {}),
    subcategories: category.subcategories.map((sub) => {
      const subTotals = sumCounts([sub.id], counts);
      return {
        id: sub.id,
        slug: sub.slug,
        name: pickTranslation(sub.translations, locale)?.name ?? sub.slug,
        questionCount: subTotals.total,
        difficulty: difficultyOut(subTotals),
        ...(answered
          ? { progress: progressOf(answeredIn([sub.id], answered), subTotals.total) }
          : {}),
      };
    }),
    exams: category.exams.map((exam) => {
      // An exam without subcategories draws from the whole category.
      const ids =
        exam.subcategories.length > 0 ? exam.subcategories.map((s) => s.id) : subcategoryIds;
      return {
        id: exam.id,
        slug: exam.slug,
        title: pickTranslation(exam.translations, locale)?.title ?? exam.slug,
        questionCount: exam.questionCount,
        availableQuestions: availableFor(ids, counts, exam.difficulty),
        difficulty: exam.difficulty ? fromDbDifficulty(exam.difficulty) : null,
      };
    }),
  };
}

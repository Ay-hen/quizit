import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { DAY_MS, computeStreaks, dayKey, lastDayKeys } from "../../lib/dates.js";
import type { LocaleCode } from "../../lib/i18n.js";
import { percentOf } from "../exams/exam-scoring.js";
import { listHistory } from "../exams/exams.service.js";
import { loadSubcategoryLookup } from "../../lib/taxonomy-lookup.js";

const ACTIVITY_LOOKBACK_DAYS = 400;
const WEAK_THRESHOLD_PERCENT = 70;
const STALE_AFTER_DAYS = 14;

const round2 = (value: number) => Math.round(value * 100) / 100;

// ---------------------------------------------------------------- overview

export async function getOverview(userId: string, options: { timezone: string; locale: LocaleCode }) {
  const now = new Date();
  const today = dayKey(now, options.timezone);
  const since = new Date(now.getTime() - ACTIVITY_LOOKBACK_DAYS * DAY_MS);
  const graded = { userId, isCorrect: { not: null } };

  const [user, gradedGroups, questionsAnswered, attempts, recent, running, activity, mistakes, bookmarks] =
    await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { dailyGoal: true } }),
      prisma.userAnswer.groupBy({ by: ["isCorrect"], where: graded, _count: { _all: true } }),
      prisma.userProgress.count({ where: { userId, timesSeen: { gt: 0 } } }),
      prisma.examAttempt.aggregate({
        where: { userId, status: "SUBMITTED" },
        _avg: { scoreOutOf20: true },
        _sum: { durationSeconds: true },
        _count: { _all: true },
      }),
      listHistory(userId, { status: "SUBMITTED", locale: options.locale, page: 1, pageSize: 5 }),
      prisma.examAttempt.findFirst({
        where: { userId, status: "IN_PROGRESS" },
        orderBy: { startedAt: "desc" },
        select: {
          id: true,
          mode: true,
          correctionMode: true,
          startedAt: true,
          timeLimitSeconds: true,
          _count: { select: { questions: true, answers: true } },
        },
      }),
      prisma.userAnswer.findMany({
        where: { ...graded, answeredAt: { gte: since } },
        select: { answeredAt: true },
      }),
      prisma.userProgress.count({ where: { userId, inMistakes: true, question: { isActive: true } } }),
      prisma.bookmark.count({ where: { userId } }),
    ]);

  if (!user) throw new AppError(401, "UNAUTHORIZED", "Account no longer exists");

  const correct = gradedGroups.find((group) => group.isCorrect === true)?._count._all ?? 0;
  const incorrect = gradedGroups.find((group) => group.isCorrect === false)?._count._all ?? 0;

  const days = activity.map((row) => dayKey(row.answeredAt, options.timezone));
  const answeredToday = days.filter((day) => day === today).length;
  const average = attempts._avg.scoreOutOf20;

  return {
    totals: {
      questionsAnswered,
      answers: correct + incorrect,
      correct,
      incorrect,
      successRate: percentOf(correct, correct + incorrect),
      examsCompleted: attempts._count._all,
      averageScore: average === null ? null : round2(Number(average)),
    },
    studyTimeSeconds: attempts._sum.durationSeconds ?? 0,
    streak: computeStreaks(days, today),
    dailyGoal: {
      target: user.dailyGoal,
      answeredToday,
      percent: Math.min(100, Math.round((answeredToday / user.dailyGoal) * 100)),
      reached: answeredToday >= user.dailyGoal,
    },
    recentExams: recent.items,
    continueLearning: running
      ? {
          attemptId: running.id,
          mode: running.mode,
          correctionMode: running.correctionMode,
          startedAt: running.startedAt,
          timeLimitSeconds: running.timeLimitSeconds,
          totalQuestions: running._count.questions,
          answeredCount: running._count.answers,
        }
      : null,
    mistakesCount: mistakes,
    bookmarksCount: bookmarks,
  };
}

// -------------------------------------------------------------- statistics

export async function getStatistics(
  userId: string,
  options: { days: number; timezone: string; locale: LocaleCode },
) {
  const now = new Date();
  const today = dayKey(now, options.timezone);
  const keys = lastDayKeys(today, options.days);
  // One extra day of margin so timezone offsets never cut off the first day.
  const since = new Date(now.getTime() - (options.days + 1) * DAY_MS);

  const [answers, attempts, lookup] = await Promise.all([
    prisma.userAnswer.findMany({
      where: { userId, isCorrect: { not: null }, answeredAt: { gte: since } },
      select: { answeredAt: true, isCorrect: true, question: { select: { subcategoryId: true } } },
    }),
    prisma.examAttempt.findMany({
      where: { userId, status: "SUBMITTED", submittedAt: { gte: since } },
      orderBy: { submittedAt: "asc" },
      select: { submittedAt: true, scoreOutOf20: true },
    }),
    loadSubcategoryLookup(options.locale),
  ]);

  const byDay = new Map(keys.map((key) => [key, { answered: 0, correct: 0 }]));
  const byCategory = new Map<string, { slug: string; name: string; answered: number; correct: number }>();
  let correct = 0;
  let incorrect = 0;

  for (const answer of answers) {
    const bucket = byDay.get(dayKey(answer.answeredAt, options.timezone));
    if (!bucket) continue; // outside the requested window

    bucket.answered += 1;
    if (answer.isCorrect) {
      bucket.correct += 1;
      correct += 1;
    } else {
      incorrect += 1;
    }

    const info = lookup.get(answer.question.subcategoryId);
    if (info) {
      const entry = byCategory.get(info.categorySlug) ?? {
        slug: info.categorySlug,
        name: info.categoryName,
        answered: 0,
        correct: 0,
      };
      entry.answered += 1;
      if (answer.isCorrect) entry.correct += 1;
      byCategory.set(info.categorySlug, entry);
    }
  }

  return {
    days: options.days,
    timezone: options.timezone,
    correctVsIncorrect: { correct, incorrect },
    series: keys.map((date) => {
      const bucket = byDay.get(date)!;
      return { date, ...bucket, successRate: percentOf(bucket.correct, bucket.answered) };
    }),
    byCategory: [...byCategory.values()]
      .map((entry) => ({ ...entry, successRate: percentOf(entry.correct, entry.answered) }))
      .sort((a, b) => b.answered - a.answered),
    exams: attempts
      .filter((attempt) => byDay.has(dayKey(attempt.submittedAt!, options.timezone)))
      .map((attempt) => ({
        date: dayKey(attempt.submittedAt!, options.timezone),
        scoreOutOf20: Number(attempt.scoreOutOf20 ?? 0),
      })),
  };
}

// ------------------------------------------------------------- weak topics

export async function getWeakTopics(
  userId: string,
  options: { locale: LocaleCode; minAnswers: number; limit: number },
) {
  const [rows, lookup] = await Promise.all([
    prisma.userProgress.findMany({
      where: { userId, timesSeen: { gt: 0 }, question: { isActive: true } },
      select: {
        timesSeen: true,
        timesCorrect: true,
        inMistakes: true,
        question: { select: { subcategoryId: true } },
      },
    }),
    loadSubcategoryLookup(options.locale),
  ]);

  const bySubcategory = new Map<string, { answers: number; correct: number; mistakes: number }>();
  for (const row of rows) {
    const entry = bySubcategory.get(row.question.subcategoryId) ?? {
      answers: 0,
      correct: 0,
      mistakes: 0,
    };
    entry.answers += row.timesSeen;
    entry.correct += row.timesCorrect;
    if (row.inMistakes) entry.mistakes += 1;
    bySubcategory.set(row.question.subcategoryId, entry);
  }

  const items = [...bySubcategory.entries()]
    .filter(([subcategoryId, entry]) => lookup.has(subcategoryId) && entry.answers >= options.minAnswers)
    .map(([subcategoryId, entry]) => {
      const info = lookup.get(subcategoryId)!;
      const successRate = percentOf(entry.correct, entry.answers);
      return {
        category: { slug: info.categorySlug, name: info.categoryName },
        subcategory: { slug: info.subcategorySlug, name: info.subcategoryName },
        answers: entry.answers,
        correct: entry.correct,
        successRate,
        mistakes: entry.mistakes,
        weak: successRate < WEAK_THRESHOLD_PERCENT,
      };
    })
    .sort((a, b) => a.successRate - b.successRate || b.answers - a.answers)
    .slice(0, options.limit);

  return { thresholdPercent: WEAK_THRESHOLD_PERCENT, minAnswers: options.minAnswers, items };
}

// ---------------------------------------------------------- smart revision

/** What there is to revise right now: mistakes, never-seen questions, stale ones, weak topics. */
export async function getRevision(userId: string, options: { locale: LocaleCode }) {
  const staleBefore = new Date(Date.now() - STALE_AFTER_DAYS * DAY_MS);
  const active = { isActive: true };

  const [activeTotal, seenTotal, stale, mistakes, weak] = await Promise.all([
    prisma.question.count({ where: active }),
    prisma.userProgress.count({ where: { userId, timesSeen: { gt: 0 }, question: active } }),
    prisma.userProgress.count({
      where: { userId, timesSeen: { gt: 0 }, lastAnsweredAt: { lt: staleBefore }, question: active },
    }),
    prisma.userProgress.count({ where: { userId, inMistakes: true, question: active } }),
    getWeakTopics(userId, { locale: options.locale, minAnswers: 3, limit: 3 }),
  ]);

  return {
    mistakes,
    unseen: Math.max(0, activeTotal - seenTotal),
    notReviewedRecently: stale,
    staleAfterDays: STALE_AFTER_DAYS,
    weakTopics: weak.items,
  };
}

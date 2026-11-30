import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", () => ({
  prisma: {
    category: { findMany: vi.fn() },
    userAnswer: { findMany: vi.fn(), groupBy: vi.fn() },
    examAttempt: { findMany: vi.fn(), aggregate: vi.fn(), findFirst: vi.fn() },
    userProgress: { findMany: vi.fn(), count: vi.fn() },
    question: { count: vi.fn() },
    user: { findUnique: vi.fn() },
    bookmark: { count: vi.fn() },
  },
}));
vi.mock("../exams/exams.service.js", () => ({
  listHistory: vi.fn().mockResolvedValue({ items: [] }),
}));

import { prisma } from "../../config/prisma.js";
import { dayKey } from "../../lib/dates.js";
import { getOverview, getRevision, getStatistics, getWeakTopics } from "./progress.service.js";

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;

const categories = [
  {
    slug: "dev",
    translations: [{ locale: "fr", name: "Développement" }],
    subcategories: [{ id: "sub-java", slug: "java", translations: [{ locale: "fr", name: "Java" }] }],
  },
  {
    slug: "networks",
    translations: [{ locale: "fr", name: "Réseaux" }],
    subcategories: [{ id: "sub-osi", slug: "tcp-ip-osi", translations: [{ locale: "fr", name: "TCP/IP et OSI" }] }],
  },
];

const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000);

beforeEach(() => {
  vi.clearAllMocks();
  // Freeze "now" at midday UTC so day buckets never depend on when the tests run.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-19T12:00:00Z"));
  db.category.findMany.mockResolvedValue(categories);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getStatistics", () => {
  it("fills every day of the window, buckets answers per day and aggregates by category", async () => {
    db.userAnswer.findMany.mockResolvedValue([
      { answeredAt: hoursAgo(1), isCorrect: true, question: { subcategoryId: "sub-java" } },
      { answeredAt: hoursAgo(1), isCorrect: false, question: { subcategoryId: "sub-java" } },
      { answeredAt: hoursAgo(1), isCorrect: true, question: { subcategoryId: "sub-osi" } },
      { answeredAt: hoursAgo(24 * 20), isCorrect: true, question: { subcategoryId: "sub-osi" } }, // outside 7 days
    ]);
    db.examAttempt.findMany.mockResolvedValue([{ submittedAt: hoursAgo(1), scoreOutOf20: 12.5 }]);

    const stats = await getStatistics("u1", { days: 7, timezone: "UTC", locale: "fr" });

    expect(stats.series).toHaveLength(7);
    expect(stats.series[6].date).toBe(dayKey(new Date(), "UTC"));
    expect(stats.series.filter((day) => day.answered === 0)).toHaveLength(6);
    expect(stats.series[6]).toMatchObject({ answered: 3, correct: 2, successRate: 66.7 });
    expect(stats.correctVsIncorrect).toEqual({ correct: 2, incorrect: 1 });
    expect(stats.byCategory).toEqual([
      { slug: "dev", name: "Développement", answered: 2, correct: 1, successRate: 50 },
      { slug: "networks", name: "Réseaux", answered: 1, correct: 1, successRate: 100 },
    ]);
    expect(stats.exams).toEqual([{ date: dayKey(new Date(), "UTC"), scoreOutOf20: 12.5 }]);
  });
});

describe("getWeakTopics", () => {
  const row = (subcategoryId: string, timesSeen: number, timesCorrect: number, inMistakes = false) => ({
    timesSeen,
    timesCorrect,
    inMistakes,
    question: { subcategoryId },
  });

  it("ranks subcategories from weakest to strongest and ignores topics with too few answers", async () => {
    db.userProgress.findMany.mockResolvedValue([
      row("sub-java", 5, 1, true),
      row("sub-java", 3, 1, true),
      row("sub-osi", 6, 6),
    ]);

    const result = await getWeakTopics("u1", { locale: "fr", minAnswers: 3, limit: 5 });

    expect(result.items.map((item) => item.subcategory.slug)).toEqual(["java", "tcp-ip-osi"]);
    expect(result.items[0]).toMatchObject({ answers: 8, correct: 2, successRate: 25, mistakes: 2, weak: true });
    expect(result.items[1]).toMatchObject({ successRate: 100, weak: false });
  });

  it("drops topics below the minimum number of answers", async () => {
    db.userProgress.findMany.mockResolvedValue([row("sub-java", 2, 0)]);
    const result = await getWeakTopics("u1", { locale: "fr", minAnswers: 3, limit: 5 });
    expect(result.items).toEqual([]);
  });
});

describe("getOverview", () => {
  beforeEach(() => {
    db.user.findUnique.mockResolvedValue({ dailyGoal: 10 });
    db.userAnswer.groupBy.mockResolvedValue([
      { isCorrect: true, _count: { _all: 30 } },
      { isCorrect: false, _count: { _all: 10 } },
    ]);
    db.userProgress.count.mockResolvedValue(25);
    db.examAttempt.aggregate.mockResolvedValue({
      _avg: { scoreOutOf20: 14.256 },
      _sum: { durationSeconds: 3600 },
      _count: { _all: 4 },
    });
    db.examAttempt.findFirst.mockResolvedValue(null);
    db.bookmark.count.mockResolvedValue(2);
  });

  it("combines totals, daily goal and streak", async () => {
    db.userAnswer.findMany.mockResolvedValue([
      ...Array(4).fill({ answeredAt: hoursAgo(0.5) }),
      { answeredAt: hoursAgo(26) },
    ]);

    const overview = await getOverview("u1", { timezone: "UTC", locale: "fr" });

    expect(overview.totals).toMatchObject({
      questionsAnswered: 25,
      answers: 40,
      correct: 30,
      incorrect: 10,
      successRate: 75,
      examsCompleted: 4,
      averageScore: 14.26,
    });
    expect(overview.studyTimeSeconds).toBe(3600);
    expect(overview.dailyGoal).toEqual({ target: 10, answeredToday: 4, percent: 40, reached: false });
    // 4 answers today and one yesterday: a 2-day streak
    expect(overview.streak).toEqual({ current: 2, longest: 2 });
    expect(overview.continueLearning).toBeNull();
    expect(overview.bookmarksCount).toBe(2);
  });

  it("reports an average score of null before any exam is finished", async () => {
    db.examAttempt.aggregate.mockResolvedValue({
      _avg: { scoreOutOf20: null },
      _sum: { durationSeconds: null },
      _count: { _all: 0 },
    });
    db.userAnswer.groupBy.mockResolvedValue([]);
    db.userAnswer.findMany.mockResolvedValue([]);

    const overview = await getOverview("u1", { timezone: "UTC", locale: "fr" });
    expect(overview.totals.averageScore).toBeNull();
    expect(overview.totals.successRate).toBe(0);
    expect(overview.streak).toEqual({ current: 0, longest: 0 });
    expect(overview.dailyGoal.reached).toBe(false);
  });
});

describe("getRevision", () => {
  it("summarizes what there is to revise", async () => {
    db.question.count.mockResolvedValue(100);
    db.userProgress.count
      .mockResolvedValueOnce(60) // seen
      .mockResolvedValueOnce(12) // stale
      .mockResolvedValueOnce(7); // mistakes
    db.userProgress.findMany.mockResolvedValue([]);

    const revision = await getRevision("u1", { locale: "fr" });

    expect(revision).toMatchObject({ unseen: 40, notReviewedRecently: 12, mistakes: 7, staleAfterDays: 14 });
  });
});

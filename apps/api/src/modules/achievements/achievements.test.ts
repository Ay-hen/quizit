import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", () => ({
  prisma: {
    achievement: { findMany: vi.fn() },
    userAchievement: { findMany: vi.fn(), createMany: vi.fn() },
    examAttempt: { count: vi.fn() },
    userAnswer: { count: vi.fn(), findMany: vi.fn() },
  },
}));

import { prisma } from "../../config/prisma.js";
import { longestCorrectRun } from "./achievement-rules.js";
import { evaluateAchievements, listAchievements } from "./achievements.service.js";

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;

const achievement = (code: string, metric: string, threshold: number) => ({
  id: `id-${code}`,
  code,
  icon: "Trophy",
  metric,
  threshold,
  sortOrder: 0,
  translations: [{ locale: "fr", name: `Nom ${code}`, description: `Description ${code}` }],
});

const options = { timezone: "UTC", locale: "fr" as const };

describe("longestCorrectRun", () => {
  it("finds the longest streak of correct answers", () => {
    expect(longestCorrectRun([])).toBe(0);
    expect(longestCorrectRun([true, true, false, true, true, true])).toBe(3);
    expect(longestCorrectRun([false, false])).toBe(0);
  });
});

describe("evaluateAchievements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.userAchievement.createMany.mockResolvedValue({ count: 1 });
  });

  it("unlocks the achievements whose threshold is reached and returns them translated", async () => {
    db.achievement.findMany.mockResolvedValue([
      achievement("first-exam", "EXAMS_COMPLETED", 1),
      achievement("answered-100", "QUESTIONS_ANSWERED", 100),
    ]);
    db.userAchievement.findMany.mockResolvedValue([]);
    db.examAttempt.count.mockResolvedValue(1);
    db.userAnswer.count.mockResolvedValue(40);

    const unlocked = await evaluateAchievements("u1", options);

    expect(unlocked).toEqual([
      { code: "first-exam", icon: "Trophy", name: "Nom first-exam", description: "Description first-exam" },
    ]);
    expect(db.userAchievement.createMany).toHaveBeenCalledWith({
      data: [{ userId: "u1", achievementId: "id-first-exam" }],
      skipDuplicates: true,
    });
  });

  it("does not award an achievement twice and skips work when everything is unlocked", async () => {
    db.achievement.findMany.mockResolvedValue([achievement("first-exam", "EXAMS_COMPLETED", 1)]);
    db.userAchievement.findMany.mockResolvedValue([{ achievementId: "id-first-exam" }]);

    expect(await evaluateAchievements("u1", options)).toEqual([]);
    expect(db.examAttempt.count).not.toHaveBeenCalled();
    expect(db.userAchievement.createMany).not.toHaveBeenCalled();
  });

  it("unlocks the correct-answers streak from recent graded answers", async () => {
    db.achievement.findMany.mockResolvedValue([achievement("correct-streak-10", "CORRECT_STREAK", 10)]);
    db.userAchievement.findMany.mockResolvedValue([]);
    db.userAnswer.findMany.mockResolvedValue(
      [...Array(12).fill(true), false, true].map((isCorrect) => ({ isCorrect })),
    );

    const unlocked = await evaluateAchievements("u1", options);
    expect(unlocked.map((a) => a.code)).toEqual(["correct-streak-10"]);
  });

  it("unlocks the study streak from consecutive days of activity", async () => {
    const day = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
    db.achievement.findMany.mockResolvedValue([achievement("study-streak-7", "STUDY_STREAK_DAYS", 7)]);
    db.userAchievement.findMany.mockResolvedValue([]);
    db.userAnswer.findMany.mockResolvedValue([0, 1, 2, 3, 4, 5, 6].map((n) => ({ answeredAt: day(n) })));

    const unlocked = await evaluateAchievements("u1", options);
    expect(unlocked.map((a) => a.code)).toEqual(["study-streak-7"]);
  });
});

describe("listAchievements", () => {
  it("shows progress capped at the threshold and the unlock date", async () => {
    const unlockedAt = new Date("2026-11-01");
    db.achievement.findMany.mockResolvedValue([
      achievement("first-exam", "EXAMS_COMPLETED", 1),
      achievement("answered-100", "QUESTIONS_ANSWERED", 100),
    ]);
    db.userAchievement.findMany.mockResolvedValue([{ achievementId: "id-first-exam", unlockedAt }]);
    db.examAttempt.count.mockResolvedValue(5);
    db.userAnswer.count.mockResolvedValue(40);

    const items = await listAchievements("u1", options);

    expect(items[0]).toMatchObject({ code: "first-exam", unlocked: true, unlockedAt, progress: 1 });
    expect(items[1]).toMatchObject({ code: "answered-100", unlocked: false, progress: 40, threshold: 100 });
  });
});

import type { AchievementMetric } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { DAY_MS, computeStreaks, dayKey } from "../../lib/dates.js";
import { pickTranslation, type LocaleCode } from "../../lib/i18n.js";
import { longestCorrectRun } from "./achievement-rules.js";

export type NewAchievement = {
  code: string;
  icon: string;
  name: string;
  description: string;
};

type Options = { timezone: string; locale: LocaleCode };

/** How far back answers are inspected for streaks. Older runs were already seen at an earlier evaluation. */
const STREAK_LOOKBACK_ANSWERS = 500;
const STUDY_LOOKBACK_DAYS = 400;

async function loadMetrics(
  userId: string,
  needed: Set<AchievementMetric>,
  timezone: string,
): Promise<Map<AchievementMetric, number>> {
  const values = new Map<AchievementMetric, number>();
  const graded = { userId, isCorrect: { not: null } };

  const tasks: Promise<void>[] = [];

  if (needed.has("EXAMS_COMPLETED")) {
    tasks.push(
      prisma.examAttempt
        .count({ where: { userId, status: "SUBMITTED" } })
        .then((n) => void values.set("EXAMS_COMPLETED", n)),
    );
  }
  if (needed.has("QUESTIONS_ANSWERED")) {
    tasks.push(
      prisma.userAnswer
        .count({ where: graded })
        .then((n) => void values.set("QUESTIONS_ANSWERED", n)),
    );
  }
  if (needed.has("CORRECT_STREAK")) {
    tasks.push(
      prisma.userAnswer
        .findMany({
          where: graded,
          orderBy: { answeredAt: "desc" },
          take: STREAK_LOOKBACK_ANSWERS,
          select: { isCorrect: true },
        })
        .then((rows) =>
          void values.set("CORRECT_STREAK", longestCorrectRun(rows.map((row) => row.isCorrect === true))),
        ),
    );
  }
  if (needed.has("STUDY_STREAK_DAYS")) {
    const now = new Date();
    tasks.push(
      prisma.userAnswer
        .findMany({
          where: { ...graded, answeredAt: { gte: new Date(now.getTime() - STUDY_LOOKBACK_DAYS * DAY_MS) } },
          select: { answeredAt: true },
        })
        .then((rows) => {
          const days = new Set(rows.map((row) => dayKey(row.answeredAt, timezone)));
          values.set("STUDY_STREAK_DAYS", computeStreaks(days, dayKey(now, timezone)).longest);
        }),
    );
  }

  await Promise.all(tasks);
  return values;
}

const translationFilter = (locale: LocaleCode) => ({
  where: { locale: { in: [locale, "fr"] as LocaleCode[] } },
});

/**
 * Unlocks every achievement whose threshold is now reached and returns the newly
 * unlocked ones. Called when an exam is submitted.
 */
export async function evaluateAchievements(
  userId: string,
  options: Options,
): Promise<NewAchievement[]> {
  const [achievements, unlocked] = await Promise.all([
    prisma.achievement.findMany({
      orderBy: { sortOrder: "asc" },
      include: { translations: translationFilter(options.locale) },
    }),
    prisma.userAchievement.findMany({ where: { userId }, select: { achievementId: true } }),
  ]);

  const unlockedIds = new Set(unlocked.map((row) => row.achievementId));
  const pending = achievements.filter((achievement) => !unlockedIds.has(achievement.id));
  if (pending.length === 0) return [];

  const metrics = await loadMetrics(
    userId,
    new Set(pending.map((achievement) => achievement.metric)),
    options.timezone,
  );

  const reached = pending.filter(
    (achievement) => (metrics.get(achievement.metric) ?? 0) >= achievement.threshold,
  );
  if (reached.length === 0) return [];

  // skipDuplicates covers two exams being submitted at the same moment.
  await prisma.userAchievement.createMany({
    data: reached.map((achievement) => ({ userId, achievementId: achievement.id })),
    skipDuplicates: true,
  });

  return reached.map((achievement) => {
    const translation = pickTranslation(achievement.translations, options.locale);
    return {
      code: achievement.code,
      icon: achievement.icon,
      name: translation?.name ?? achievement.code,
      description: translation?.description ?? "",
    };
  });
}

export async function listAchievements(userId: string, options: Options) {
  const [achievements, unlocked] = await Promise.all([
    prisma.achievement.findMany({
      orderBy: { sortOrder: "asc" },
      include: { translations: translationFilter(options.locale) },
    }),
    prisma.userAchievement.findMany({
      where: { userId },
      select: { achievementId: true, unlockedAt: true },
    }),
  ]);

  const unlockedAt = new Map(unlocked.map((row) => [row.achievementId, row.unlockedAt]));
  const metrics = await loadMetrics(
    userId,
    new Set(achievements.map((achievement) => achievement.metric)),
    options.timezone,
  );

  return achievements.map((achievement) => {
    const translation = pickTranslation(achievement.translations, options.locale);
    const at = unlockedAt.get(achievement.id) ?? null;
    return {
      code: achievement.code,
      icon: achievement.icon,
      name: translation?.name ?? achievement.code,
      description: translation?.description ?? "",
      threshold: achievement.threshold,
      progress: Math.min(metrics.get(achievement.metric) ?? 0, achievement.threshold),
      unlocked: at !== null,
      unlockedAt: at,
    };
  });
}

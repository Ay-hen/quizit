/**
 * Runs against a REAL PostgreSQL database (not mocked). Skipped unless TEST_DATABASE_URL is
 * set. The schema must be applied first:
 *
 *   TEST_DATABASE_URL=postgresql://qcm:pw@localhost:5432/qcm_test npx prisma db push --skip-generate
 *   TEST_DATABASE_URL=... npm run test:integration
 *
 * It creates its own rows (unique slugs/emails) and deletes them afterwards.
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordGradedAnswers, type LearningDb } from "./learning-profile.service.js";
import { rebuildProfile, type RebuildDb } from "./profile-rebuild.js";
import { recommend, type RecommendationDb } from "./recommendations.service.js";

const url = process.env.TEST_DATABASE_URL;
const prisma = url ? new PrismaClient({ datasourceUrl: url }) : (undefined as unknown as PrismaClient);
const run = describe.skipIf(!url);

const tag = randomUUID().slice(0, 8);
let userId: string;
let categoryId: string;
let subcategoryId: string;
const questionIds: string[] = [];

run("learning engine on PostgreSQL", () => {
  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `learn-${tag}@test.local`, passwordHash: "x", name: "Learner" },
    });
    userId = user.id;
    const category = await prisma.category.create({ data: { slug: `cat-${tag}`, icon: "Code2" } });
    categoryId = category.id;
    await prisma.categoryTranslation.create({
      data: { categoryId, locale: "fr", name: "Catégorie test", description: "d" },
    });
    const sub = await prisma.subcategory.create({ data: { categoryId, slug: `sub-${tag}` } });
    subcategoryId = sub.id;
    await prisma.subcategoryTranslation.create({
      data: { subcategoryId, locale: "fr", name: "Sujet test" },
    });
    for (let i = 0; i < 6; i++) {
      const q = await prisma.question.create({
        data: {
          code: `T${tag.toUpperCase().replace(/[^A-Z0-9]/g, "X")}-${String(i + 1).padStart(3, "0")}`,
          subcategoryId,
          difficulty: i % 2 ? "HARD" : "EASY",
          tags: [`sub-${tag}`, i < 3 ? "joins" : "indexes"],
          fingerprint: `fp-${tag}-${i}`,
          translations: { create: { locale: "fr", text: `Question ${i}`, explanation: "SECRET-EXPLANATION" } },
          options: {
            create: [0, 1, 2, 3].map((position) => ({
              position,
              isCorrect: position === 1,
              translations: { create: { locale: "fr", text: `Option ${position}` } },
            })),
          },
        },
      });
      questionIds.push(q.id);
    }
  });

  afterAll(async () => {
    await prisma.userTopicMastery.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
    await prisma.category.delete({ where: { id: categoryId } }); // cascades subcategory
    await prisma.$disconnect();
  });

  it("records an answer in the profile inside a real transaction", async () => {
    await prisma.$transaction((tx) =>
      recordGradedAnswers(tx, userId, [{ questionId: questionIds[0], correct: true, at: new Date() }]),
    );
    const rows = await prisma.userTopicMastery.findMany({ where: { userId } });
    expect(rows.map((r) => r.scope).sort()).toEqual(["CATEGORY", "SUBCATEGORY", "TOPIC"]);
    expect(rows.every((r) => r.attempts === 1 && r.correct === 1)).toBe(true);
  });

  it("does not lose updates when two answers are recorded at the same time", async () => {
    await Promise.all(
      [1, 2].map((i) =>
        prisma.$transaction((tx) =>
          recordGradedAnswers(tx, userId, [{ questionId: questionIds[i], correct: i === 1, at: new Date() }]),
        ),
      ),
    );
    const sub = await prisma.userTopicMastery.findFirstOrThrow({ where: { userId, scope: "SUBCATEGORY" } });
    expect(sub.attempts).toBe(3); // 1 from the previous test + 2 concurrent
    const topic = await prisma.userTopicMastery.findFirstOrThrow({ where: { userId, topic: "joins" } });
    expect(topic.attempts).toBe(3);
  });

  it("a rolled-back transaction leaves the profile untouched", async () => {
    const before = await prisma.userTopicMastery.findFirstOrThrow({ where: { userId, scope: "SUBCATEGORY" } });
    await expect(
      prisma.$transaction(async (tx) => {
        await recordGradedAnswers(tx, userId, [{ questionId: questionIds[3], correct: true, at: new Date() }]);
        throw new Error("answer refused");
      }),
    ).rejects.toThrow("answer refused");
    const after = await prisma.userTopicMastery.findFirstOrThrow({ where: { userId, scope: "SUBCATEGORY" } });
    expect(after.attempts).toBe(before.attempts);
  });

  it("rebuilding from UserAnswer reproduces the live profile", async () => {
    const attempt = await prisma.examAttempt.create({
      data: { userId, locale: "fr", mode: "PRACTICE", correctionMode: "IMMEDIATE", requestedQuestions: 3, status: "SUBMITTED", submittedAt: new Date() },
    });
    const base = Date.now() - 3 * 60_000;
    const results = [true, false, true];
    for (const [i, correct] of results.entries()) {
      await prisma.userAnswer.create({
        data: { attemptId: attempt.id, userId, questionId: questionIds[i], isCorrect: correct, answeredAt: new Date(base + i * 60_000) },
      });
    }
    // live profile of the same three answers, on a second user-less key space: compare after a rebuild
    await rebuildProfile(prisma as unknown as RebuildDb, userId);
    const sub = await prisma.userTopicMastery.findFirstOrThrow({ where: { userId, scope: "SUBCATEGORY" } });
    expect(sub.attempts).toBe(3);
    expect(sub.correct).toBe(2);
    expect(sub.recentOutcomes).toBe("101");
    // rebuilding twice is idempotent
    await rebuildProfile(prisma as unknown as RebuildDb, userId);
    expect(await prisma.userTopicMastery.count({ where: { userId } })).toBe(3);
  });

  it("recommends real questions without ever exposing answers or explanations", async () => {
    const result = await recommend(
      userId,
      { count: 4, locale: "fr", category: `cat-${tag}` },
      prisma as unknown as RecommendationDb,
    );
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.length).toBeLessThanOrEqual(4);
    const json = JSON.stringify(result);
    expect(json.includes("SECRET-EXPLANATION")).toBe(false);
    expect(json.includes("isCorrect")).toBe(false);
    expect(new Set(result.items.map((i) => i.question.id)).size).toBe(result.items.length);
  });

  it("keeps profiles separate per user", async () => {
    const other = await prisma.user.create({ data: { email: `other-${tag}@test.local`, passwordHash: "x", name: "Other" } });
    try {
      expect(await prisma.userTopicMastery.count({ where: { userId: other.id } })).toBe(0);
      await prisma.$transaction((tx) =>
        recordGradedAnswers(tx as unknown as LearningDb, other.id, [{ questionId: questionIds[0], correct: false, at: new Date() }]),
      );
      const mine = await prisma.userTopicMastery.findFirstOrThrow({ where: { userId, scope: "SUBCATEGORY" } });
      const theirs = await prisma.userTopicMastery.findFirstOrThrow({ where: { userId: other.id, scope: "SUBCATEGORY" } });
      expect(theirs.attempts).toBe(1);
      expect(mine.attempts).toBe(3);
    } finally {
      await prisma.user.delete({ where: { id: other.id } });
    }
  });
});

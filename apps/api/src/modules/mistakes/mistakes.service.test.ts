import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", () => ({
  prisma: { userProgress: { findMany: vi.fn(), count: vi.fn() }, question: { findMany: vi.fn() } },
}));
vi.mock("../exams/exams.service.js", () => ({
  createAttempt: vi.fn().mockResolvedValue({ attempt: { id: "a1" }, questions: [], warnings: [] }),
}));

import { prisma } from "../../config/prisma.js";
import { createAttempt } from "../exams/exams.service.js";
import { listMistakes, retryMistakes } from "./mistakes.service.js";

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;

const row = {
  timesSeen: 3,
  timesCorrect: 1,
  lastAnsweredAt: new Date("2026-11-10"),
  lastWasCorrect: false,
  question: {
    id: "q1",
    code: "JAVA-002",
    difficulty: "MEDIUM",
    tags: ["java"],
    translations: [{ locale: "fr", text: "Texte" }],
    options: [
      { id: "o1", position: 0, translations: [{ locale: "fr", text: "A" }] },
      { id: "o2", position: 1, translations: [{ locale: "fr", text: "B" }] },
    ],
    subcategory: {
      slug: "java",
      translations: [{ locale: "fr", name: "Java" }],
      category: { slug: "dev", translations: [{ locale: "fr", name: "Dév" }] },
    },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.userProgress.findMany.mockResolvedValue([row]);
  db.userProgress.count.mockResolvedValue(1);
});

describe("listMistakes", () => {
  const query = { locale: "fr" as const, page: 1, pageSize: 20, reveal: false };

  it("returns only the caller's mistakes, without answers by default, with history", async () => {
    const result = await listMistakes("u1", query);

    expect(db.userProgress.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: "u1", inMistakes: true }) }),
    );
    expect(result.items[0].history).toMatchObject({ timesSeen: 3, timesCorrect: 1, lastWasCorrect: false });
    expect(JSON.stringify(result)).not.toMatch(/isCorrect|explanation|reveal/);
    expect(db.question.findMany).not.toHaveBeenCalled();
  });

  it("adds the correct option and the explanation only when asked", async () => {
    db.question.findMany.mockResolvedValue([
      {
        id: "q1",
        options: [{ id: "o2" }],
        translations: [{ locale: "fr", explanation: "Division entière." }],
      },
    ]);

    const result = await listMistakes("u1", { ...query, reveal: true });

    expect(result.items[0]).toMatchObject({
      reveal: { correctOptionId: "o2", explanation: "Division entière." },
    });
  });
});

describe("retryMistakes", () => {
  const input = {
    questionCount: 5,
    locale: "fr" as const,
    correctionMode: "IMMEDIATE" as const,
    randomOrder: true,
  };

  it("builds a practice attempt restricted to the caller's notebook", async () => {
    await retryMistakes("u1", { ...input, category: "dev" });

    const [userId, params] = (createAttempt as unknown as Mock).mock.calls[0];
    expect(userId).toBe("u1");
    expect(params.where).toMatchObject({
      isActive: true,
      progress: { some: { userId: "u1", inMistakes: true } },
      subcategory: { category: { slug: "dev" } },
    });
    expect(params).toMatchObject({ mode: "PRACTICE", requested: 5, examId: null });
    expect(params.filters).toMatchObject({ source: "mistakes" });
    expect(params.emptyMessage).toBe("There are no mistakes to retry");
  });
});

import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", () => {
  const prisma: Record<string, unknown> = {
    exam: { findFirst: vi.fn() },
    examAttempt: { findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    examAttemptQuestion: { findUnique: vi.fn(), findMany: vi.fn() },
    userAnswer: {
      create: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
    },
    userProgress: { upsert: vi.fn(), findMany: vi.fn() },
    answerOption: { findMany: vi.fn() },
    question: { findMany: vi.fn() },
  };
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
  // lockOpenAttempt: one row back means "the attempt is still open".
  prisma.$queryRaw = vi.fn();
  return { prisma };
});

vi.mock("../achievements/achievements.service.js", () => ({
  evaluateAchievements: vi.fn().mockResolvedValue([]),
}));

vi.mock("../learning/learning-profile.service.js", () => ({
  recordGradedAnswers: vi.fn().mockResolvedValue(undefined),
}));

import { prisma } from "../../config/prisma.js";
import { recordGradedAnswers } from "../learning/learning-profile.service.js";
import { evaluateAchievements } from "../achievements/achievements.service.js";
import { generateExam, getResults, saveAnswer, submitExam } from "./exams.service.js";

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const queryRaw = (prisma as unknown as { $queryRaw: Mock }).$queryRaw;

const OPTIONS = ["o1", "o2", "o3", "o4"].map((id, i) => ({ id, isCorrect: i === 1 }));

function attemptRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "a1",
    userId: "u1",
    status: "IN_PROGRESS",
    correctionMode: "IMMEDIATE",
    locale: "fr",
    startedAt: new Date(),
    timeLimitSeconds: null,
    ...overrides,
  };
}

function examQuestion(optionOrder = ["o1", "o2", "o3", "o4"]) {
  return {
    optionOrder,
    question: {
      options: OPTIONS,
      translations: [{ locale: "fr", explanation: "Parce que o2 est la bonne réponse." }],
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  queryRaw.mockResolvedValue([{ id: "a1" }]);
});

describe("saveAnswer: immediate correction", () => {
  beforeEach(() => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow());
    db.examAttemptQuestion.findUnique.mockResolvedValue(examQuestion());
  });

  it("reveals correctness, the right option and the explanation, and records progress", async () => {
    const result = await saveAnswer("u1", "a1", "q1", "o3");

    expect(result).toMatchObject({ correct: false, correctOptionId: "o2" });
    expect(result).toHaveProperty("explanation", "Parce que o2 est la bonne réponse.");
    expect(db.userAnswer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ selectedOptionId: "o3", isCorrect: false }),
    });
    expect(db.userProgress.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ timesSeen: 1, timesCorrect: 0, inMistakes: true }),
      }),
    );
  });

  it("feeds the learning profile once, in the same transaction, with the graded result", async () => {
    await saveAnswer("u1", "a1", "q1", "o3", 12);
    expect(recordGradedAnswers).toHaveBeenCalledTimes(1);
    expect(recordGradedAnswers).toHaveBeenCalledWith(
      expect.anything(),
      "u1",
      [expect.objectContaining({ questionId: "q1", correct: false, responseSeconds: 12 })],
    );
    expect(db.userAnswer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ timeSpentSeconds: 12 }),
    });
  });

  it("ignores implausible response times", async () => {
    await saveAnswer("u1", "a1", "q1", "o2", 99999);
    expect(recordGradedAnswers).toHaveBeenCalledWith(
      expect.anything(),
      "u1",
      [expect.objectContaining({ responseSeconds: null })],
    );
  });

  it("does not touch the profile when the answer is refused as already locked", async () => {
    db.userAnswer.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" }),
    );
    await expect(saveAnswer("u1", "a1", "q1", "o2")).rejects.toMatchObject({ code: "ANSWER_LOCKED" });
    // the real transaction rolls back; the learning write is never reached before create succeeds
    expect(recordGradedAnswers).not.toHaveBeenCalled();
  });

  it("marks a correct answer as correct and keeps it out of the mistakes notebook", async () => {
    const result = await saveAnswer("u1", "a1", "q1", "o2");
    expect(result).toMatchObject({ correct: true, correctOptionId: "o2" });
    expect(db.userProgress.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ lastWasCorrect: true, inMistakes: false }),
      }),
    );
  });

  it("locks the answer: a second attempt on the same question is refused", async () => {
    db.userAnswer.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
      }),
    );
    await expect(saveAnswer("u1", "a1", "q1", "o2")).rejects.toMatchObject({
      status: 409,
      code: "ANSWER_LOCKED",
    });
  });

  it("refuses the answer if the exam was submitted while the save was starting", async () => {
    queryRaw.mockResolvedValue([]); // the attempt row is no longer IN_PROGRESS
    await expect(saveAnswer("u1", "a1", "q1", "o2")).rejects.toMatchObject({
      status: 409,
      code: "ATTEMPT_CLOSED",
    });
    expect(db.userAnswer.create).not.toHaveBeenCalled();
    expect(recordGradedAnswers).not.toHaveBeenCalled();
  });

  it("does not allow clearing an answer in immediate mode", async () => {
    await expect(saveAnswer("u1", "a1", "q1", null)).rejects.toMatchObject({ code: "ANSWER_REQUIRED" });
  });
});

describe("saveAnswer: after submission", () => {
  beforeEach(() => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow({ correctionMode: "AFTER_SUBMISSION" }));
    db.examAttemptQuestion.findUnique.mockResolvedValue(examQuestion());
  });

  it("saves the choice and reveals nothing", async () => {
    const result = await saveAnswer("u1", "a1", "q1", "o2");
    expect(result).toEqual({ saved: true, selectedOptionId: "o2" });
    expect(JSON.stringify(result)).not.toMatch(/correct|explanation/i);
    expect(db.userProgress.upsert).not.toHaveBeenCalled();
  });

  it("lets the user change an answer (upsert) and clear it", async () => {
    await saveAnswer("u1", "a1", "q1", "o3");
    expect(db.userAnswer.upsert).toHaveBeenCalledTimes(1);

    await saveAnswer("u1", "a1", "q1", null);
    expect(db.userAnswer.deleteMany).toHaveBeenCalledTimes(1);
  });
});

describe("saveAnswer: after submission, concurrency", () => {
  it("refuses a late save instead of writing an answer that will never be graded", async () => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow({ correctionMode: "AFTER_SUBMISSION" }));
    db.examAttemptQuestion.findUnique.mockResolvedValue(examQuestion());
    queryRaw.mockResolvedValue([]);
    await expect(saveAnswer("u1", "a1", "q1", "o2")).rejects.toMatchObject({ code: "ATTEMPT_CLOSED" });
    expect(db.userAnswer.upsert).not.toHaveBeenCalled();
    expect(db.userAnswer.deleteMany).not.toHaveBeenCalled();
  });
});

describe("saveAnswer: guards", () => {
  it("returns 404 for another user's attempt", async () => {
    db.examAttempt.findFirst.mockResolvedValue(null);
    await expect(saveAnswer("intruder", "a1", "q1", "o1")).rejects.toMatchObject({
      status: 404,
      code: "ATTEMPT_NOT_FOUND",
    });
    expect(db.examAttempt.findFirst).toHaveBeenCalledWith({ where: { id: "a1", userId: "intruder" } });
  });

  it("refuses answers once the exam is submitted", async () => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow({ status: "SUBMITTED" }));
    await expect(saveAnswer("u1", "a1", "q1", "o1")).rejects.toMatchObject({ code: "ATTEMPT_CLOSED" });
  });

  it("refuses answers after the time limit", async () => {
    db.examAttempt.findFirst.mockResolvedValue(
      attemptRow({ startedAt: new Date(Date.now() - 20 * 60_000), timeLimitSeconds: 600 }),
    );
    await expect(saveAnswer("u1", "a1", "q1", "o1")).rejects.toMatchObject({ code: "TIME_EXPIRED" });
  });

  it("refuses a question that is not part of the exam", async () => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow());
    db.examAttemptQuestion.findUnique.mockResolvedValue(null);
    await expect(saveAnswer("u1", "a1", "other", "o1")).rejects.toMatchObject({
      code: "QUESTION_NOT_IN_EXAM",
    });
  });

  it("refuses an option that belongs to another question", async () => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow());
    db.examAttemptQuestion.findUnique.mockResolvedValue(examQuestion());
    await expect(saveAnswer("u1", "a1", "q1", "foreign-option")).rejects.toMatchObject({
      status: 400,
      code: "INVALID_OPTION",
    });
    expect(db.userAnswer.create).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ submit

function submittedFixture() {
  return attemptRow({
    status: "SUBMITTED",
    mode: "EXAM",
    correctionMode: "AFTER_SUBMISSION",
    difficulty: null,
    submittedAt: new Date(),
    durationSeconds: 60,
    timeLimitSeconds: null,
    scoreOutOf20: 10,
    correctCount: 2,
    incorrectCount: 1,
    unansweredCount: 1,
  });
}

function resultRows() {
  const row = (questionId: string, right: string, wrong: string) => ({
    questionId,
    optionOrder: [right, wrong],
    question: {
      code: questionId.toUpperCase(),
      difficulty: "EASY",
      translations: [{ locale: "fr", text: `Texte ${questionId}`, explanation: `Explication ${questionId}` }],
      options: [
        { id: right, isCorrect: true, translations: [{ locale: "fr", text: "Bonne" }] },
        { id: wrong, isCorrect: false, translations: [{ locale: "fr", text: "Mauvaise" }] },
      ],
      subcategory: {
        slug: "java",
        translations: [{ locale: "fr", name: "Java" }],
        category: { slug: "dev", translations: [{ locale: "fr", name: "Développement" }] },
      },
    },
  });
  return [row("q1", "q1-right", "q1-wrong"), row("q2", "q2-right", "q2-wrong"), row("q3", "q3-right", "q3-wrong"), row("q4", "q4-right", "q4-wrong")];
}

function inProgressWithAnswers(correctionMode: string) {
  return {
    ...attemptRow({ correctionMode, startedAt: new Date(Date.now() - 60_000) }),
    questions: ["q1", "q2", "q3", "q4"].map((questionId) => ({ questionId })),
    answers: [
      { id: "ua1", questionId: "q1", selectedOptionId: "q1-right", isCorrect: null },
      // tampered row: claims correct although the chosen option is wrong
      { id: "ua2", questionId: "q2", selectedOptionId: "q2-wrong", isCorrect: true },
      { id: "ua3", questionId: "q3", selectedOptionId: "q3-right", isCorrect: null },
    ],
  };
}

describe("submitExam", () => {
  beforeEach(() => {
    db.answerOption.findMany.mockResolvedValue(
      ["q1", "q2", "q3", "q4"].map((questionId) => ({ id: `${questionId}-right`, questionId })),
    );
    db.examAttempt.updateMany.mockResolvedValue({ count: 1 });
    db.examAttemptQuestion.findMany.mockResolvedValue(resultRows());
    // The answers stored in the database: submitExam reads them inside its transaction.
    db.userAnswer.findMany.mockResolvedValue(inProgressWithAnswers("AFTER_SUBMISSION").answers);
  });

  it("grades from the database, not from stored flags, and stores the score out of 20", async () => {
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"))
      .mockResolvedValueOnce(submittedFixture());

    const results = await submitExam("u1", "a1");

    expect(db.examAttempt.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "a1", status: "IN_PROGRESS" },
        data: expect.objectContaining({ status: "SUBMITTED" }),
      }),
    );
    expect(db.examAttempt.update).toHaveBeenCalledWith({
      where: { id: "a1" },
      data: { scoreOutOf20: 10, correctCount: 2, incorrectCount: 1, unansweredCount: 1 },
    });
    // the tampered row is corrected
    expect(db.userAnswer.update).toHaveBeenCalledWith({ where: { id: "ua2" }, data: { isCorrect: false } });
    expect(results.score).toMatchObject({ outOf20: 10, correct: 2, incorrect: 1, unanswered: 1, total: 4 });
    expect(results.score.level).toBe("needs_improvement");
  });

  it("grades the answers stored when the attempt is closed, not a copy read earlier", async () => {
    // First read (before the transaction): no answer yet. A save lands before the claim.
    db.examAttempt.findFirst
      .mockResolvedValueOnce({ ...inProgressWithAnswers("AFTER_SUBMISSION"), answers: [] })
      .mockResolvedValueOnce(submittedFixture());

    await submitExam("u1", "a1");

    expect(db.examAttempt.update).toHaveBeenCalledWith({
      where: { id: "a1" },
      data: expect.objectContaining({ correctCount: 2, incorrectCount: 1, unansweredCount: 1 }),
    });
  });

  it("grades a submission with no answer at all as 0/20 without failing", async () => {
    db.userAnswer.findMany.mockResolvedValue([]);
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"))
      .mockResolvedValueOnce(submittedFixture());
    await submitExam("u1", "a1");
    expect(db.examAttempt.update).toHaveBeenCalledWith({
      where: { id: "a1" },
      data: { scoreOutOf20: 0, correctCount: 0, incorrectCount: 0, unansweredCount: 4 },
    });
  });

  it("refuses to grade when the answers saved differ from what the client expects", async () => {
    db.examAttempt.findFirst.mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"));
    await expect(
      submitExam("u1", "a1", {
        // the client believes q4 was answered, but nothing is stored for it
        expectedAnswers: { q1: "q1-right", q2: "q2-wrong", q3: "q3-right", q4: "q4-right" },
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "ANSWERS_OUT_OF_SYNC",
      details: { questionIds: ["q4"] },
    });
    // the claim happens inside the transaction that is rolled back by the error: nothing is scored
    expect(db.examAttempt.update).not.toHaveBeenCalled();
    expect(recordGradedAnswers).not.toHaveBeenCalled();
  });

  it("accepts a submission whose expected answers match what is stored", async () => {
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"))
      .mockResolvedValueOnce(submittedFixture());
    const results = await submitExam("u1", "a1", {
      expectedAnswers: { q1: "q1-right", q2: "q2-wrong", q3: "q3-right" },
    });
    expect(results.score.correct).toBe(2);
  });

  it("skips the integrity check once the time limit has passed and grades what is stored", async () => {
    const late = {
      ...inProgressWithAnswers("AFTER_SUBMISSION"),
      startedAt: new Date(Date.now() - 20 * 60_000),
      timeLimitSeconds: 600,
    };
    db.examAttempt.findFirst.mockResolvedValueOnce(late).mockResolvedValueOnce(submittedFixture());
    await expect(
      submitExam("u1", "a1", { expectedAnswers: { q4: "q4-right" } }),
    ).resolves.toBeDefined();
    expect(db.examAttempt.update).toHaveBeenCalled();
  });

  it("records progress for answered questions only, in after-submission mode", async () => {
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"))
      .mockResolvedValueOnce(submittedFixture());
    await submitExam("u1", "a1");
    expect(db.userProgress.upsert).toHaveBeenCalledTimes(3); // q4 was unanswered
  });

  it("feeds the learning profile once with graded answers only, when the exam is submitted", async () => {
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"))
      .mockResolvedValueOnce(submittedFixture());
    await submitExam("u1", "a1");
    expect(recordGradedAnswers).toHaveBeenCalledTimes(1);
    const graded = (recordGradedAnswers as unknown as Mock).mock.calls[0][2] as {
      questionId: string;
      correct: boolean;
    }[];
    expect(graded.map((g) => [g.questionId, g.correct])).toEqual([
      ["q1", true],
      ["q2", false],
      ["q3", true],
    ]);
  });

  it("never records answers in the profile before submission (after-submission mode)", async () => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow({ correctionMode: "AFTER_SUBMISSION" }));
    db.examAttemptQuestion.findUnique.mockResolvedValue(examQuestion());
    await saveAnswer("u1", "a1", "q1", "o2");
    expect(recordGradedAnswers).not.toHaveBeenCalled();
  });

  it("does not count immediate-mode answers again at submission", async () => {
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("IMMEDIATE"))
      .mockResolvedValueOnce(submittedFixture());
    await submitExam("u1", "a1");
    const graded = (recordGradedAnswers as unknown as Mock).mock.calls[0]?.[2] ?? [];
    expect(graded).toEqual([]);
  });

  it("a second submit of the same attempt does not touch the profile", async () => {
    db.examAttempt.findFirst.mockResolvedValue({ ...submittedFixture(), questions: [], answers: [] });
    await submitExam("u1", "a1");
    expect(recordGradedAnswers).not.toHaveBeenCalled();
  });

  it("does not record progress twice in immediate mode", async () => {
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("IMMEDIATE"))
      .mockResolvedValueOnce(submittedFixture());
    await submitExam("u1", "a1");
    expect(db.userProgress.upsert).not.toHaveBeenCalled();
  });

  it("returns newly unlocked achievements, evaluated with the requested timezone", async () => {
    (evaluateAchievements as unknown as Mock).mockResolvedValueOnce([
      { code: "first-exam", icon: "Trophy", name: "Premier examen", description: "..." },
    ]);
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"))
      .mockResolvedValueOnce(submittedFixture());

    const results = await submitExam("u1", "a1", { timezone: "Africa/Casablanca" });

    expect(results.newAchievements.map((a) => a.code)).toEqual(["first-exam"]);
    expect(evaluateAchievements).toHaveBeenCalledWith("u1", {
      timezone: "Africa/Casablanca",
      locale: "fr",
    });
  });

  it("still returns the results if achievement evaluation fails", async () => {
    (evaluateAchievements as unknown as Mock).mockRejectedValueOnce(new Error("boom"));
    db.examAttempt.findFirst
      .mockResolvedValueOnce(inProgressWithAnswers("AFTER_SUBMISSION"))
      .mockResolvedValueOnce(submittedFixture());
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const results = await submitExam("u1", "a1");

    expect(results.score.outOf20).toBe(10);
    expect(results.newAchievements).toEqual([]);
    spy.mockRestore();
  });

  it("is idempotent: submitting an already submitted exam just returns the results", async () => {
    db.examAttempt.findFirst.mockResolvedValue({ ...submittedFixture(), questions: [], answers: [] });
    const results = await submitExam("u1", "a1");
    expect(db.examAttempt.updateMany).not.toHaveBeenCalled();
    expect(results.score.outOf20).toBe(10);
    expect(results.newAchievements).toEqual([]);
    expect(evaluateAchievements).not.toHaveBeenCalled();
  });
});

describe("getResults", () => {
  it("never returns answers or explanations while the exam is still running", async () => {
    db.examAttempt.findFirst.mockResolvedValue(attemptRow());
    await expect(getResults("u1", "a1")).rejects.toMatchObject({
      status: 409,
      code: "ATTEMPT_NOT_SUBMITTED",
    });
    expect(db.examAttemptQuestion.findMany).not.toHaveBeenCalled();
  });

  it("returns per-question review with the correct option, explanation and category stats", async () => {
    db.examAttempt.findFirst.mockResolvedValue(submittedFixture());
    db.examAttemptQuestion.findMany.mockResolvedValue(resultRows());
    db.userAnswer.findMany.mockResolvedValue([
      { questionId: "q1", selectedOptionId: "q1-right", isCorrect: true },
      { questionId: "q2", selectedOptionId: "q2-wrong", isCorrect: false },
    ]);

    const results = await getResults("u1", "a1");

    expect(results.questions[0]).toMatchObject({
      number: 1,
      isCorrect: true,
      correctOptionId: "q1-right",
      explanation: "Explication q1",
    });
    expect(results.questions[1]).toMatchObject({ isCorrect: false, selectedOptionId: "q2-wrong" });
    expect(results.questions[2]).toMatchObject({ isCorrect: null, selectedOptionId: null });
    expect(results.byCategory).toEqual([
      { slug: "dev", name: "Développement", correct: 1, total: 4, percent: 25 },
    ]);
  });
});

// ---------------------------------------------------------------- generate

describe("generateExam", () => {
  beforeEach(() => {
    db.examAttempt.create.mockResolvedValue({ id: "a1" });
    // view built right after creation
    db.examAttempt.findFirst.mockResolvedValue(attemptRow());
    db.examAttemptQuestion.findMany.mockResolvedValue([]);
    db.userAnswer.findMany.mockResolvedValue([]);
    db.question.findMany.mockImplementation(
      async (args: { where: { id?: { in: string[] } } }) => {
        if (args.where.id) {
          return args.where.id.in.map((id) => ({
            id,
            code: id.toUpperCase(),
            options: ["a", "b", "c", "d"].map((o) => ({ id: `${id}-${o}` })),
          }));
        }
        return ["q1", "q2", "q3"].map((id) => ({ id }));
      },
    );
  });

  const base = { locale: "fr" as const, mode: "PRACTICE" as const, randomOrder: true };

  it("picks unseen questions first and snapshots questions with their option order", async () => {
    db.userProgress.findMany.mockResolvedValue([{ questionId: "q1", lastAnsweredAt: new Date() }]);

    await generateExam("u1", { ...base, questionCount: 2 });

    const data = db.examAttempt.create.mock.calls[0][0].data;
    const created = data.questions.create as { questionId: string; position: number; optionOrder: string[] }[];
    expect(created.map((q) => q.questionId).sort()).toEqual(["q2", "q3"]); // q1 was seen
    expect(created.map((q) => q.position).sort()).toEqual([0, 1]);
    for (const q of created) {
      expect([...q.optionOrder].sort()).toEqual(["a", "b", "c", "d"].map((o) => `${q.questionId}-${o}`));
    }
    expect(data.correctionMode).toBe("IMMEDIATE"); // practice default
  });

  it("defaults to correction after submission in exam mode and applies the time limit", async () => {
    db.userProgress.findMany.mockResolvedValue([]);
    await generateExam("u1", { ...base, mode: "EXAM", questionCount: 2, timeLimitMinutes: 30 });
    const data = db.examAttempt.create.mock.calls[0][0].data;
    expect(data.correctionMode).toBe("AFTER_SUBMISSION");
    expect(data.timeLimitSeconds).toBe(1800);
  });

  it("warns when fewer questions exist than requested", async () => {
    db.userProgress.findMany.mockResolvedValue([]);
    const result = await generateExam("u1", { ...base, questionCount: 25 });
    expect(result.warnings).toEqual([{ code: "FEWER_QUESTIONS_AVAILABLE", requested: 25, available: 3 }]);
  });

  it("keeps the original option order in sequential mode", async () => {
    db.userProgress.findMany.mockResolvedValue([]);
    await generateExam("u1", { ...base, randomOrder: false, questionCount: 3 });
    const created = db.examAttempt.create.mock.calls[0][0].data.questions.create as {
      questionId: string;
      optionOrder: string[];
    }[];
    expect(created.map((q) => q.questionId)).toEqual(["q1", "q2", "q3"]);
    expect(created[0].optionOrder).toEqual(["q1-a", "q1-b", "q1-c", "q1-d"]);
  });

  it("fails clearly when no question matches", async () => {
    db.question.findMany.mockResolvedValue([]);
    db.userProgress.findMany.mockResolvedValue([]);
    await expect(generateExam("u1", { ...base, questionCount: 5 })).rejects.toMatchObject({
      status: 422,
      code: "NO_QUESTIONS_AVAILABLE",
    });
  });

  it("returns 404 for an unknown exam template", async () => {
    db.exam.findFirst.mockResolvedValue(null);
    await expect(generateExam("u1", { ...base, examSlug: "nope" })).rejects.toMatchObject({
      status: 404,
      code: "EXAM_NOT_FOUND",
    });
  });
});

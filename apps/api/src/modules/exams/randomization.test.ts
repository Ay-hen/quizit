import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", () => {
  const prisma: Record<string, unknown> = {
    exam: { findFirst: vi.fn() },
    examAttempt: { findFirst: vi.fn(), create: vi.fn() },
    examAttemptQuestion: { findMany: vi.fn() },
    userAnswer: { findMany: vi.fn() },
    userProgress: { findMany: vi.fn() },
    question: { findMany: vi.fn() },
  };
  return { prisma };
});
vi.mock("../achievements/achievements.service.js", () => ({ evaluateAchievements: vi.fn() }));
vi.mock("../learning/learning-profile.service.js", () => ({ recordGradedAnswers: vi.fn() }));

import { prisma } from "../../config/prisma.js";
import { evaluateAttempt } from "./exam-scoring.js";
import { generateExam, getAttemptView } from "./exams.service.js";
import { shuffle } from "./question-selection.js";

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;

const QUESTION_IDS = Array.from({ length: 12 }, (_, i) => `q${i + 1}`);
const optionIds = (qid: string) => ["a", "b", "c", "d"].map((o) => `${qid}-${o}`);

type CreatedQuestion = { questionId: string; position: number; optionOrder: string[] };

async function drawAttempt() {
  db.examAttempt.create.mockClear();
  await generateExam("u1", { locale: "fr", mode: "PRACTICE", randomOrder: true, questionCount: QUESTION_IDS.length });
  const data = db.examAttempt.create.mock.calls[0]![0].data;
  return (data.questions.create as CreatedQuestion[]).slice().sort((a, b) => a.position - b.position);
}

beforeEach(() => {
  vi.clearAllMocks();
  db.examAttempt.create.mockResolvedValue({ id: "a1" });
  db.examAttempt.findFirst.mockResolvedValue({
    id: "a1", userId: "u1", status: "IN_PROGRESS", correctionMode: "AFTER_SUBMISSION", mode: "PRACTICE",
    locale: "fr", startedAt: new Date(), timeLimitSeconds: null, randomOrder: true, requestedQuestions: 12, difficulty: null,
  });
  db.examAttemptQuestion.findMany.mockResolvedValue([]);
  db.userAnswer.findMany.mockResolvedValue([]);
  db.userProgress.findMany.mockResolvedValue([]);
  db.question.findMany.mockImplementation(async (args: { where: { id?: { in: string[] } } }) =>
    args.where.id
      ? args.where.id.in.map((id) => ({ id, code: id, options: optionIds(id).map((oid) => ({ id: oid })) }))
      : QUESTION_IDS.map((id) => ({ id })),
  );
});

describe("every new attempt gets its own random order", () => {
  it("keeps all options of each question, only reordered", async () => {
    const drawn = await drawAttempt();
    expect(drawn.map((q) => q.questionId).sort()).toEqual([...QUESTION_IDS].sort());
    for (const q of drawn) expect([...q.optionOrder].sort()).toEqual(optionIds(q.questionId));
  });

  it("produces different option orders and different question orders across attempts", async () => {
    const attempts = [];
    for (let i = 0; i < 15; i++) attempts.push(await drawAttempt());

    const questionOrders = new Set(attempts.map((a) => a.map((q) => q.questionId).join(",")));
    expect(questionOrders.size).toBeGreaterThan(1);

    const optionOrdersOfFirstQuestion = new Set(
      attempts.map((a) => a.find((q) => q.questionId === "q1")!.optionOrder.join(",")),
    );
    expect(optionOrdersOfFirstQuestion.size).toBeGreaterThan(1);
  });

  it("shuffles questions independently of each other", async () => {
    const drawn = await drawAttempt();
    const orders = new Set(drawn.map((q) => q.optionOrder.map((id) => id.split("-")[1]).join("")));
    // 12 questions, 24 possible orders each: all being identical would mean one shared shuffle
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe("the order stays stable during an attempt", () => {
  const optionRow = (qid: string, letter: string, position: number) => ({
    id: `${qid}-${letter}`,
    position,
    translations: [{ locale: "fr", text: `Option ${letter}` }],
  });
  const row = (qid: string, position: number, order: string[]) => ({
    questionId: qid,
    position,
    optionOrder: order,
    recommendation: null,
    question: {
      id: qid, code: qid, difficulty: "EASY", tags: [],
      translations: [{ locale: "fr", text: `Question ${qid}` }],
      // the database returns options in their ORIGINAL position order, whatever the attempt order is
      options: ["a", "b", "c", "d"].map((l, i) => optionRow(qid, l, i)),
      subcategory: {
        slug: "s", translations: [{ locale: "fr", name: "S" }],
        category: { slug: "c", translations: [{ locale: "fr", name: "C" }] },
      },
    },
  });

  it("a page refresh returns exactly the order stored when the attempt was created", async () => {
    const stored = ["q1-c", "q1-a", "q1-d", "q1-b"];
    db.examAttemptQuestion.findMany.mockResolvedValue([row("q1", 0, stored)]);

    const first = await getAttemptView("u1", "a1");
    const refreshed = await getAttemptView("u1", "a1");

    expect(first.questions[0]!.options.map((o) => o.id)).toEqual(stored);
    expect(refreshed).toEqual(first);
  });

  it("never exposes which option is correct or where it ended up", async () => {
    db.examAttemptQuestion.findMany.mockResolvedValue([row("q1", 0, ["q1-d", "q1-c", "q1-b", "q1-a"])]);
    const view = await getAttemptView("u1", "a1");
    expect(JSON.stringify(view)).not.toMatch(/isCorrect|correctOptionId|explanation/);
    // options carry an id and a text, never a letter or a position
    expect(Object.keys(view.questions[0]!.options[0]!).sort()).toEqual(["id", "text"]);
  });
});

describe("answers are graded by option id, never by displayed position", () => {
  it("a correct answer stays correct wherever the shuffle put it", () => {
    const correct = "q1-b";
    for (let run = 0; run < 50; run++) {
      const shown = shuffle(optionIds("q1")); // what the student sees, in this order
      const position = shown.indexOf(correct);

      const result = evaluateAttempt({
        questionIds: ["q1"],
        answers: [{ questionId: "q1", selectedOptionId: shown[position]! }],
        correctOptionByQuestion: new Map([["q1", correct]]),
      });
      expect(result.correct).toBe(1);

      // picking whatever sits in the slot where the correct one USED to be (original index 1)
      // is only right if it is still the same option
      const sameSlot = shown[1]!;
      const slotResult = evaluateAttempt({
        questionIds: ["q1"],
        answers: [{ questionId: "q1", selectedOptionId: sameSlot }],
        correctOptionByQuestion: new Map([["q1", correct]]),
      });
      expect(slotResult.correct).toBe(sameSlot === correct ? 1 : 0);
    }
  });
});

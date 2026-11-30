import { describe, expect, it } from "vitest";
import {
  computeScore,
  evaluateAttempt,
  findAnswerMismatches,
  isExpired,
  levelFor,
  percentOf,
} from "./exam-scoring.js";

describe("computeScore", () => {
  it("matches the example from the spec: 30 correct out of 40 is 15/20", () => {
    expect(computeScore(30, 40)).toBe(15);
  });

  it("covers the extremes and avoids NaN on an empty exam", () => {
    expect(computeScore(0, 10)).toBe(0);
    expect(computeScore(10, 10)).toBe(20);
    expect(computeScore(0, 0)).toBe(0);
  });

  it("rounds to 2 decimals", () => {
    expect(computeScore(1, 3)).toBe(6.67);
    expect(computeScore(2, 3)).toBe(13.33);
    expect(computeScore(7, 9)).toBe(15.56);
  });
});

describe("percentOf", () => {
  it("returns a percentage with one decimal", () => {
    expect(percentOf(30, 40)).toBe(75);
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(0, 0)).toBe(0);
  });
});

describe("levelFor", () => {
  it.each([
    [20, "excellent"],
    [18, "excellent"],
    [17.99, "very_good"],
    [16, "very_good"],
    [15.99, "good"],
    [14, "good"],
    [13.99, "needs_improvement"],
    [10, "needs_improvement"],
    [9.99, "keep_practicing"],
    [0, "keep_practicing"],
  ])("score %s is %s", (score, level) => {
    expect(levelFor(score)).toBe(level);
  });

  it("uses the score as computed from real counts (9/10 is exactly 18)", () => {
    expect(levelFor(computeScore(9, 10))).toBe("excellent");
  });
});

describe("evaluateAttempt", () => {
  const correctOptionByQuestion = new Map([
    ["q1", "q1-right"],
    ["q2", "q2-right"],
    ["q3", "q3-right"],
    ["q4", "q4-right"],
  ]);

  it("counts correct, incorrect and unanswered, and scores unanswered as wrong", () => {
    const result = evaluateAttempt({
      questionIds: ["q1", "q2", "q3", "q4"],
      answers: [
        { questionId: "q1", selectedOptionId: "q1-right" },
        { questionId: "q2", selectedOptionId: "q2-wrong" },
        { questionId: "q3", selectedOptionId: "q3-right" },
      ],
      correctOptionByQuestion,
    });
    expect(result).toMatchObject({ total: 4, correct: 2, incorrect: 1, unanswered: 1, score: 10 });
  });

  it("treats a cleared answer (null option) as unanswered", () => {
    const result = evaluateAttempt({
      questionIds: ["q1"],
      answers: [{ questionId: "q1", selectedOptionId: null }],
      correctOptionByQuestion,
    });
    expect(result).toMatchObject({ correct: 0, incorrect: 0, unanswered: 1 });
  });

  it("ignores answers for questions that are not part of the exam", () => {
    const result = evaluateAttempt({
      questionIds: ["q1"],
      answers: [
        { questionId: "q1", selectedOptionId: "q1-right" },
        { questionId: "q2", selectedOptionId: "q2-right" },
      ],
      correctOptionByQuestion,
    });
    expect(result).toMatchObject({ total: 1, correct: 1, unanswered: 0, score: 20 });
  });
});

describe("isExpired", () => {
  const startedAt = new Date("2026-01-01T10:00:00Z");

  it("never expires without a time limit", () => {
    expect(isExpired({ startedAt, timeLimitSeconds: null }, new Date("2030-01-01"))).toBe(false);
  });

  it("allows a short grace period after the limit", () => {
    const limit = { startedAt, timeLimitSeconds: 600 };
    expect(isExpired(limit, new Date("2026-01-01T10:10:03Z"))).toBe(false);
    expect(isExpired(limit, new Date("2026-01-01T10:10:06Z"))).toBe(true);
  });
});

describe("findAnswerMismatches", () => {
  const stored = [
    { questionId: "q1", selectedOptionId: "o1" },
    { questionId: "q2", selectedOptionId: "o2" },
    { questionId: "q3", selectedOptionId: null },
  ];

  it("is empty when the client and the database agree", () => {
    expect(findAnswerMismatches({ q1: "o1", q2: "o2" }, stored)).toEqual([]);
    expect(findAnswerMismatches({}, [])).toEqual([]);
  });

  it("reports an answer the client expects but the database lacks", () => {
    expect(findAnswerMismatches({ q1: "o1", q2: "o2", q4: "o4" }, stored)).toEqual(["q4"]);
  });

  it("reports a different stored option", () => {
    expect(findAnswerMismatches({ q1: "o1", q2: "other" }, stored)).toEqual(["q2"]);
  });

  it("reports a stored answer the client does not know about (a cleared answer that survived)", () => {
    expect(findAnswerMismatches({ q1: "o1" }, stored)).toEqual(["q2"]);
  });

  it("an empty client state against stored answers is a mismatch for every stored answer", () => {
    expect(findAnswerMismatches({}, stored)).toEqual(["q1", "q2"]);
  });
});

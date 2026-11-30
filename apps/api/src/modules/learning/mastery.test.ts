import { describe, expect, it } from "vitest";
import { baselineEwma, confidence, consistency, decayMastery, effectiveMastery, ewmaModel } from "./mastery.js";
import { applyObservation, emptyState } from "./learning-state.js";
import { assessAt, cfg, daysAfter, play, row, stateWith, T0 } from "./learning-fixtures.js";

describe("baseline formula", () => {
  it("is M_new = 0.8 x M_old + 0.2 x R", () => {
    expect(baselineEwma(0.5, 1)).toBeCloseTo(0.6);
    expect(baselineEwma(0.5, 0)).toBeCloseTo(0.4);
    expect(baselineEwma(0.9, 1)).toBeCloseTo(0.92);
  });
});

describe("mastery estimation", () => {
  it("rises after a correct answer and falls after a wrong one", () => {
    expect(play("1").mastery).toBeGreaterThan(0.5);
    expect(play("0").mastery).toBeLessThan(0.5);
  });

  it("stays within 0..1", () => {
    expect(play("1".repeat(60)).mastery).toBeLessThanOrEqual(1);
    expect(play("0".repeat(60)).mastery).toBeGreaterThanOrEqual(0);
  });

  it("weights recent performance: same results, better when the good ones are recent", () => {
    const improving = play("0000011111");
    const declining = play("1111100000");
    expect(improving.mastery).toBeGreaterThan(declining.mastery);
  });

  it("settles on the 0.2 baseline weight once enough answers exist", () => {
    const state = play("1".repeat(10));
    const next = applyObservation(state, { correct: false, difficulty: "MEDIUM", at: daysAfter(T0, 11) }, cfg);
    // medium difficulty, no repeated-mistake bonus: exactly the baseline
    expect(next.mastery).toBeCloseTo(0.8 * effectiveMastery(state, daysAfter(T0, 11), cfg), 5);
  });

  it("counts a success on a hard question more than on an easy one", () => {
    const easy = play("1", { difficulty: "EASY" }).mastery;
    const hard = play("1", { difficulty: "HARD" }).mastery;
    expect(hard).toBeGreaterThan(easy);
  });

  it("punishes failing an easy question more than failing a hard one", () => {
    expect(play("0", { difficulty: "EASY" }).mastery).toBeLessThan(play("0", { difficulty: "HARD" }).mastery);
  });

  it("penalises repeated mistakes more than an isolated one", () => {
    const base = play("1111");
    const isolated = play("0", { from: base });
    const afterTwoMistakes = play("00", { from: base });
    const third = play("0", { from: afterTwoMistakes });
    const dropIsolated = base.mastery - isolated.mastery;
    const dropThird = afterTwoMistakes.mastery - third.mastery;
    // third consecutive mistake moves it by a larger share of what is left
    expect(dropThird / afterTwoMistakes.mastery).toBeGreaterThan(dropIsolated / base.mastery);
  });

  it("forgets: unpracticed high mastery decays, low mastery is left alone", () => {
    expect(decayMastery(0.9, T0, daysAfter(T0, 60), cfg)).toBeCloseTo(0.7, 5); // half the distance to 0.5
    expect(decayMastery(0.9, T0, T0, cfg)).toBeCloseTo(0.9);
    expect(decayMastery(0.2, T0, daysAfter(T0, 300), cfg)).toBe(0.2);
    expect(effectiveMastery(stateWith({ mastery: 0.9, attempts: 10 }), daysAfter(T0, 120), cfg)).toBeLessThan(0.65);
  });

  it("is pluggable: the model id is recorded and another model can replace it", () => {
    expect(ewmaModel.id).toBe("ewma-v1");
    const constant = { id: "stub", update: () => 0.77 };
    const next = applyObservation(emptyState(cfg), { correct: true, difficulty: "EASY", at: T0 }, cfg, constant);
    expect(next.mastery).toBe(0.77);
  });

  it("does not mutate the input state", () => {
    const before = emptyState(cfg);
    const snapshot = JSON.stringify(before);
    applyObservation(before, { correct: true, difficulty: "EASY", at: T0 }, cfg);
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe("counters and timing", () => {
  it("tracks attempts, correct answers, streak and per-difficulty results", () => {
    const state = play("1101");
    expect(state.attempts).toBe(4);
    expect(state.correct).toBe(3);
    expect(state.consecutiveCorrect).toBe(1);
    expect(state.byDifficulty.MEDIUM).toEqual({ attempts: 4, correct: 3 });
    expect(state.recentOutcomes).toBe("1101");
  });

  it("keeps only the recent window", () => {
    expect(play("1".repeat(50)).recentOutcomes).toHaveLength(cfg.mastery.recentWindow);
  });

  it("averages response time only over answers that have one", () => {
    let s = emptyState(cfg);
    s = applyObservation(s, { correct: true, difficulty: "EASY", at: T0, responseSeconds: 10 }, cfg);
    s = applyObservation(s, { correct: true, difficulty: "EASY", at: T0, responseSeconds: null }, cfg);
    s = applyObservation(s, { correct: true, difficulty: "EASY", at: T0, responseSeconds: 20 }, cfg);
    expect(s.timedAttempts).toBe(2);
    expect(s.responseTimeSeconds).toBe(30);
    expect(s.attempts).toBe(3);
  });
});

describe("confidence with limited attempts", () => {
  it("is 0 without data and grows with attempts", () => {
    expect(confidence(emptyState(cfg), cfg)).toBe(0);
    expect(confidence(play("1"), cfg)).toBeLessThan(confidence(play("1".repeat(5)), cfg));
    expect(confidence(play("1".repeat(5)), cfg)).toBeLessThan(confidence(play("1".repeat(20)), cfg));
    expect(confidence(play("1".repeat(20)), cfg)).toBeLessThanOrEqual(1);
  });

  it("is lower when results are erratic", () => {
    expect(confidence(play("10101010"), cfg)).toBeLessThan(confidence(play("11111111"), cfg));
    expect(consistency("1010")).toBe(0);
    expect(consistency("11")).toBeNull();
  });

  it("one wrong answer never makes a topic weak: it is reported as insufficient data", () => {
    const a = assessAt(row("TOPIC", "sub-sql", play("0"), { topic: "joins" }));
    expect(a.status).toBe("insufficient_data");
    const b = assessAt(row("TOPIC", "sub-sql", play("000"), { topic: "joins" }));
    expect(b.status).toBe("insufficient_data");
  });

  it("a consistent run of mistakes with enough data is weak", () => {
    const a = assessAt(row("TOPIC", "sub-sql", play("0000000"), { topic: "joins" }));
    expect(a.status).toBe("weak");
  });
});

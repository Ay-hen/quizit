import { describe, expect, it } from "vitest";
import { intervalDays, intervalFactor, revisionUrgency, scheduleReview } from "./spaced-repetition.js";
import { applyObservation } from "./learning-state.js";
import { cfg, daysAfter, play, T0 } from "./learning-fixtures.js";

const DAY = 86_400_000;
const daysUntilNext = (s: { nextReviewAt: Date | null; lastPracticedAt: Date | null }) =>
  (s.nextReviewAt!.getTime() - s.lastPracticedAt!.getTime()) / DAY;

describe("interval ladder", () => {
  it("is 1, 3, 7, 14, 30 days then grows up to the cap", () => {
    expect([0, 1, 2, 3, 4].map((stage) => intervalDays(stage, 1, cfg))).toEqual([1, 3, 7, 14, 30]);
    expect(intervalDays(5, 1, cfg)).toBeCloseTo(45);
    expect(intervalDays(20, 1, cfg)).toBe(cfg.spacedRepetition.maxIntervalDays);
  });

  it("adapts to performance: strong stable mastery stretches it, weak shortens it", () => {
    expect(intervalFactor(0.95, 1, cfg)).toBeGreaterThan(1);
    expect(intervalFactor(0.2, 0.2, cfg)).toBeLessThan(1);
    expect(intervalFactor(0.5, 0.5, cfg)).toBeCloseTo(1);
    expect(intervalFactor(1, 1, cfg)).toBeLessThanOrEqual(cfg.spacedRepetition.maxFactor);
    expect(intervalFactor(0, 0, cfg)).toBeGreaterThanOrEqual(cfg.spacedRepetition.minFactor);
  });
});

describe("scheduling", () => {
  it("first answer ever schedules the first revision in about a day", () => {
    const s = play("1");
    expect(s.reviewStage).toBe(0);
    expect(daysUntilNext(s)).toBeGreaterThan(0.6);
    expect(daysUntilNext(s)).toBeLessThan(1.4);
  });

  it("a wrong first answer also gives a 1 day revision", () => {
    expect(play("0").reviewStage).toBe(0);
  });

  it("reviewing exactly when due climbs the ladder", () => {
    let s = play("1");
    const stages: number[] = [];
    for (let i = 0; i < 4; i++) {
      s = applyObservation(s, { correct: true, difficulty: "MEDIUM", at: s.nextReviewAt! }, cfg);
      stages.push(s.reviewStage);
    }
    expect(stages).toEqual([1, 2, 3, 4]);
  });

  it("answering many questions of the same topic in one sitting advances the stage once", () => {
    let s = play("1");
    const due = s.nextReviewAt!;
    for (let i = 0; i < 10; i++) {
      s = applyObservation(s, { correct: true, difficulty: "MEDIUM", at: new Date(due.getTime() + i * 60_000) }, cfg);
    }
    expect(s.reviewStage).toBe(1);
  });

  it("practicing early (cramming) does not advance the schedule", () => {
    const first = play("1");
    const early = applyObservation(first, { correct: true, difficulty: "MEDIUM", at: daysAfter(T0, 0.5) }, cfg);
    expect(early.reviewStage).toBe(first.reviewStage);
    expect(early.nextReviewAt).toEqual(first.nextReviewAt);
  });

  it("a mistake sends the concept back", () => {
    let s = play("1");
    for (let i = 0; i < 3; i++) s = applyObservation(s, { correct: true, difficulty: "MEDIUM", at: s.nextReviewAt! }, cfg);
    expect(s.reviewStage).toBe(3);
    const missed = applyObservation(s, { correct: false, difficulty: "MEDIUM", at: daysAfter(s.nextReviewAt!, 1) }, cfg);
    expect(missed.reviewStage).toBe(1);
    expect(daysUntilNext(missed)).toBeLessThan(5);
  });

  it("repeated mistakes restart the ladder", () => {
    let s = play("1");
    for (let i = 0; i < 3; i++) s = applyObservation(s, { correct: true, difficulty: "MEDIUM", at: s.nextReviewAt! }, cfg);
    s = applyObservation(s, { correct: false, difficulty: "MEDIUM", at: daysAfter(s.nextReviewAt!, 1) }, cfg);
    s = applyObservation(s, { correct: false, difficulty: "MEDIUM", at: daysAfter(s.lastPracticedAt!, 1) }, cfg);
    expect(s.reviewStage).toBe(0);
  });

  it("a mistake inside the same session pulls a far review to at most one day", () => {
    const next = scheduleReview(
      { reviewStage: 3, stageChangedAt: T0, nextReviewAt: daysAfter(T0, 14) },
      { correct: false, now: daysAfter(T0, 0.1), mastery: 0.5, consistency: 0.5, consecutiveIncorrect: 1 },
      cfg,
    );
    expect(next.reviewStage).toBe(3);
    expect(next.nextReviewAt!.getTime() - daysAfter(T0, 0.1).getTime()).toBeLessThanOrEqual(DAY);
  });
});

describe("revision urgency", () => {
  const schedule = { reviewStage: 1, nextReviewAt: daysAfter(T0, 3) };
  it("is 0 before the due date, 0.5 at it, and rises to 1", () => {
    expect(revisionUrgency(schedule, daysAfter(T0, 2), cfg)).toBe(0);
    expect(revisionUrgency(schedule, daysAfter(T0, 3), cfg)).toBeCloseTo(0.5);
    expect(revisionUrgency(schedule, daysAfter(T0, 4.5), cfg)).toBeGreaterThan(0.5);
    expect(revisionUrgency(schedule, daysAfter(T0, 300), cfg)).toBe(1);
  });
  it("is 0 when nothing is scheduled", () => {
    expect(revisionUrgency({ reviewStage: 0, nextReviewAt: null }, T0, cfg)).toBe(0);
  });
});

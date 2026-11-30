import { describe, expect, it } from "vitest";
import { difficultyFit, difficultyPlan } from "./difficulty-adaptation.js";
import { cfg, play } from "./learning-fixtures.js";

describe("difficulty adaptation", () => {
  it("starts at medium", () => {
    expect(play("").difficultyLevel).toBe(1);
  });

  it("raises the level after consistently correct answers", () => {
    expect(play("111").difficultyLevel).toBe(2);
    expect(difficultyPlan(play("111"), cfg).pattern).toBe("rising");
  });

  it("does not exceed the hardest level", () => {
    expect(play("1".repeat(12)).difficultyLevel).toBe(2);
  });

  it("lowers the level and reinforces fundamentals after repeated mistakes", () => {
    const s = play("00");
    expect(s.difficultyLevel).toBe(0);
    const plan = difficultyPlan(s, cfg);
    expect(plan.pattern).toBe("struggling");
    expect(plan.reinforceFundamentals).toBe(true);
  });

  it("does not go below the easiest level", () => {
    expect(play("0".repeat(10)).difficultyLevel).toBe(0);
  });

  it("keeps the level and asks for extra practice when results are inconsistent", () => {
    const s = play("10110110");
    const plan = difficultyPlan(s, cfg);
    expect(plan.pattern).toBe("inconsistent");
    expect(plan.extraPractice).toBe(true);
    expect(plan.targetLevel).toBe(s.difficultyLevel);
  });

  it("a streak on easy questions does not push a medium learner up", () => {
    expect(play("111", { difficulty: "EASY" }).difficultyLevel).toBe(1);
  });

  it("a miss on a hard question does not push a medium learner down", () => {
    expect(play("00", { difficulty: "HARD" }).difficultyLevel).toBe(1);
  });

  it("fit prefers questions at the target level", () => {
    const plan = difficultyPlan(play("111"), cfg); // target hard
    expect(difficultyFit(2, plan)).toBe(1);
    expect(difficultyFit(1, plan)).toBeLessThan(1);
    expect(difficultyFit(0, plan)).toBeLessThan(difficultyFit(1, plan));
  });

  it("when struggling, harder-than-target questions are held back further", () => {
    const plan = difficultyPlan(play("00"), cfg); // target easy, reinforce
    expect(difficultyFit(1, plan)).toBeLessThan(0.8);
  });
});

import { describe, expect, it } from "vitest";
import { buildRetryPlan } from "./retry-plan.js";

const base = {
  requestedQuestions: 20,
  mode: "EXAM" as const,
  correctionMode: "AFTER_SUBMISSION" as const,
  timeLimitSeconds: 1800 as number | null,
};

describe("buildRetryPlan", () => {
  it("replays a category exam with the same settings and always asks for a fresh shuffle", () => {
    const plan = buildRetryPlan({
      ...base,
      filters: { examSlug: null, category: "networks", subcategory: "dns-dhcp", difficulty: "hard" },
    });
    expect(plan).toEqual({
      kind: "standard",
      category: "networks",
      subcategory: "dns-dhcp",
      difficulty: "hard",
      questionCount: 20,
      mode: "EXAM",
      correctionMode: "AFTER_SUBMISSION",
      timeLimitMinutes: 30,
      randomOrder: true,
    });
  });

  it("uses the exam template alone when there is one", () => {
    const plan = buildRetryPlan({
      ...base,
      filters: { examSlug: "networks-basics", category: "networks", subcategory: null },
    });
    expect(plan.examSlug).toBe("networks-basics");
    expect(plan.category).toBeUndefined();
  });

  it("recognises adaptive sessions and mistake retries", () => {
    expect(buildRetryPlan({ ...base, filters: { strategy: "adaptive", category: null, mix: {} } }).kind).toBe("adaptive");
    const mistakes = buildRetryPlan({ ...base, filters: { source: "mistakes", category: "os" } });
    expect(mistakes.kind).toBe("mistakes");
    expect(mistakes.mode).toBe("PRACTICE"); // the notebook endpoint is practice only
  });

  it("ignores junk in the stored filters instead of forwarding it", () => {
    const plan = buildRetryPlan({
      ...base,
      timeLimitSeconds: null,
      filters: { category: "../etc/passwd", difficulty: "impossible", examSlug: 42 },
    });
    expect(plan.category).toBeUndefined();
    expect(plan.difficulty).toBeUndefined();
    expect(plan.examSlug).toBeUndefined();
    expect(plan.timeLimitMinutes).toBeUndefined();
  });

  it("copes with missing filters and clamps the question count", () => {
    expect(buildRetryPlan({ ...base, filters: null, requestedQuestions: 500 }).questionCount).toBe(200);
    expect(buildRetryPlan({ ...base, filters: undefined, requestedQuestions: 0 }).questionCount).toBe(1);
  });
});

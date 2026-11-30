import { describe, expect, it } from "vitest";
import { buildWeaknessReport } from "./weakness.js";
import { assessAt, cfg, daysAfter, play, row, stateWith, T0 } from "./learning-fixtures.js";

/** Subcategory rows reproducing the example of the specification. */
const specExample = () => {
  const profile: Record<string, number> = {
    java: 0.85,
    sql: 0.32,
    python: 0.72,
    "machine-learning": 0.24,
    networking: 0.45,
    algorithms: 0.91,
  };
  return Object.entries(profile).map(([id, mastery]) =>
    assessAt(row("SUBCATEGORY", id, stateWith({ mastery, attempts: 20, recentOutcomes: "1".repeat(10) }))),
  );
};

describe("weakness detection", () => {
  it("identifies Machine Learning and SQL as the priority areas, weakest first", () => {
    const report = buildWeaknessReport(specExample(), cfg);
    expect(report.priorityAreas.map((a) => a.row.subcategoryId)).toEqual(["machine-learning", "sql"]);
    expect(report.weakSubcategories).toHaveLength(2);
  });

  it("keeps strong subjects out of the weak lists but lists them as strengths", () => {
    const report = buildWeaknessReport(specExample(), cfg);
    expect(report.strongest.map((a) => a.row.subcategoryId)).toEqual(["algorithms", "java", "python"]);
  });

  it("classifies by mastery band", () => {
    const status = (m: number) => assessAt(row("SUBCATEGORY", "x", stateWith({ mastery: m, attempts: 20 }))).status;
    expect(status(0.3)).toBe("weak");
    expect(status(0.55)).toBe("developing");
    expect(status(0.8)).toBe("strong");
    expect(status(0.95)).toBe("mastered");
  });

  it("falls back to developing areas when nothing is weak", () => {
    const rows = [0.6, 0.8].map((m, i) => assessAt(row("SUBCATEGORY", `s${i}`, stateWith({ mastery: m, attempts: 20 }))));
    expect(buildWeaknessReport(rows, cfg).priorityAreas.map((a) => a.row.subcategoryId)).toEqual(["s0"]);
  });

  it("does not report thin data as weakness", () => {
    const report = buildWeaknessReport([assessAt(row("TOPIC", "s", play("0"), { topic: "joins" }))], cfg);
    expect(report.weakTopics).toHaveLength(0);
    expect(report.insufficientData).toBe(1);
  });

  it("separates the three levels", () => {
    const weakState = stateWith({ mastery: 0.2, attempts: 12 });
    const rows = [
      assessAt(row("CATEGORY", "c", weakState)),
      assessAt(row("SUBCATEGORY", "s", weakState)),
      assessAt(row("TOPIC", "s", weakState, { topic: "joins" })),
    ];
    const report = buildWeaknessReport(rows, cfg);
    expect([report.weakCategories.length, report.weakSubcategories.length, report.weakTopics.length]).toEqual([1, 1, 1]);
  });
});

describe("signals", () => {
  it("flags declining performance", () => {
    const a = assessAt(row("TOPIC", "s", play("1111111100000"), { topic: "t" }));
    expect(a.flags.declining).toBe(true);
    expect(assessAt(row("TOPIC", "s", play("0000011111111"), { topic: "t" })).flags.declining).toBe(false);
  });

  it("flags topics not practiced recently and lists them for revision", () => {
    const state = play("1111", { start: T0 });
    const later = daysAfter(T0, 40);
    const a = assessAt(row("TOPIC", "s", state, { topic: "t" }), later);
    expect(a.flags.stale).toBe(true);
    expect(a.due).toBe(true);
    expect(buildWeaknessReport([a], cfg).needsRevision).toHaveLength(1);
  });

  it("flags frequently misunderstood concepts (same mistakes keep coming back)", () => {
    const a = assessAt(row("TOPIC", "s", play("1001001010"), { topic: "t" }));
    expect(a.flags.repeatedMistakes).toBe(true);
    expect(buildWeaknessReport([a], cfg).frequentlyMisunderstood).toHaveLength(1);
  });

  it("detects good on easy, poor on hard", () => {
    let s = play("1111", { difficulty: "EASY" });
    s = play("000", { difficulty: "HARD", from: s });
    const a = assessAt(row("TOPIC", "s", s, { topic: "t" }));
    expect(a.flags.difficultyGap).toBe(true);
    expect(buildWeaknessReport([a], cfg).difficultyGaps).toHaveLength(1);
  });

  it("reports the highest difficulty handled", () => {
    let s = play("11", { difficulty: "EASY" });
    s = play("11", { difficulty: "MEDIUM", from: s });
    expect(assessAt(row("TOPIC", "s", s, { topic: "t" })).handledDifficulty).toBe("MEDIUM");
  });
});

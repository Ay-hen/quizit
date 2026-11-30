import { describe, expect, it } from "vitest";
import { allocateSession, buildSession, largestRemainder, type MixSignals } from "./session-mix.js";
import { buildContext, rankCandidates, type Candidate } from "./ranking.js";
import { assessAt, candidate, cfg, daysAfter, play, row, stateWith, T0 } from "./learning-fixtures.js";

const typical: MixSignals = { hasHistory: true, hasWeak: true, hasDue: true, weakShare: 0.2, coverage: 0.5 };
const sum = (a: Record<string, number>) => Object.values(a).reduce((x, y) => x + y, 0);

describe("allocation", () => {
  it("starts at 12 weak / 6 spaced / 4 unseen / 3 exploration for 25 questions", () => {
    expect(allocateSession(25, typical, cfg)).toEqual({ weak: 12, spaced: 6, unseen: 4, explore: 3 });
  });

  it("always adds up to the requested size, for any size", () => {
    for (const n of [1, 5, 10, 25, 50, 100, 137, 200]) {
      for (const s of [typical, { ...typical, hasWeak: false }, { ...typical, hasDue: false }, { ...typical, weakShare: 0.6 }, { ...typical, coverage: 0.1 }]) {
        expect(sum(allocateSession(n, s, cfg))).toBe(n);
      }
    }
  });

  it("new user: pure exploration", () => {
    expect(allocateSession(10, { ...typical, hasHistory: false, hasWeak: false, hasDue: false }, cfg)).toEqual({ weak: 0, spaced: 0, unseen: 0, explore: 10 });
  });

  it("no weak area: the weak share goes elsewhere", () => {
    const a = allocateSession(25, { ...typical, hasWeak: false }, cfg);
    expect(a.weak).toBe(0);
    expect(a.spaced).toBeGreaterThan(6);
  });

  it("nothing due: no revision slots", () => {
    const a = allocateSession(25, { ...typical, hasDue: false }, cfg);
    expect(a.spaced).toBe(0);
    expect(a.weak).toBeGreaterThan(12);
  });

  it("many weak areas shift towards weak topics; low coverage towards unseen", () => {
    expect(allocateSession(25, { ...typical, weakShare: 0.6 }, cfg).weak).toBeGreaterThan(12);
    expect(allocateSession(25, { ...typical, coverage: 0.1 }, cfg).unseen).toBeGreaterThan(4);
  });

  it("keeps at least one exploration slot in a weak-heavy session of 5 or more", () => {
    for (const n of [5, 8, 10]) {
      expect(allocateSession(n, { ...typical, weakShare: 0.9 }, cfg).explore).toBeGreaterThanOrEqual(1);
    }
  });

  it("largest remainder never loses a question", () => {
    expect(sum(largestRemainder(7, { weak: 1, spaced: 1, unseen: 1, explore: 1 }))).toBe(7);
  });
});

describe("building a session", () => {
  const NOW = daysAfter(T0, 10);
  const profile = [
    row("SUBCATEGORY", "sub-sql", stateWith({ mastery: 0.25, attempts: 15 })),
    row("TOPIC", "sub-java", { ...play("1111"), lastPracticedAt: daysAfter(NOW, -8), nextReviewAt: daysAfter(NOW, -2) }, { topic: "loops" }),
    row("SUBCATEGORY", "sub-java", { ...play("1111"), lastPracticedAt: daysAfter(NOW, -8), nextReviewAt: daysAfter(NOW, -2) }),
  ];
  const ctx = buildContext(profile.map((r) => assessAt(r, NOW)), NOW, cfg);

  const pool = (): Candidate[] => [
    ...Array.from({ length: 20 }, (_, i) => candidate({ subcategoryId: "sub-sql", subcategorySlug: "sql", topics: [`t${i % 5}`] })),
    ...Array.from({ length: 10 }, () => candidate({ subcategoryId: "sub-java", topics: ["loops"] })),
    ...Array.from({ length: 10 }, (_, i) => candidate({ subcategoryId: "sub-java", topics: [`new${i}`] })),
    ...Array.from({ length: 10 }, (_, i) => candidate({ subcategoryId: "sub-net", subcategorySlug: "tcp-ip-osi", categorySlug: "networks", topics: [`n${i}`] })),
  ];
  const signals: MixSignals = { hasHistory: true, hasWeak: true, hasDue: true, weakShare: 0.3, coverage: 0.5 };

  it("returns the requested number of distinct questions", () => {
    const plan = buildSession(rankCandidates(pool(), ctx), 25, signals, cfg);
    expect(plan.items).toHaveLength(25);
    expect(new Set(plan.items.map((i) => i.candidate.id)).size).toBe(25);
    expect(sum(plan.actual)).toBe(25);
  });

  it("draws weak, revision, unseen and exploration questions", () => {
    const plan = buildSession(rankCandidates(pool(), ctx), 25, signals, cfg);
    expect(plan.actual.weak).toBeGreaterThan(0);
    expect(plan.actual.spaced).toBeGreaterThan(0);
    expect(plan.actual.unseen).toBeGreaterThan(0);
    expect(plan.actual.explore).toBeGreaterThan(0);
  });

  it("does not take everything from the weakest subject: exploration reaches other areas", () => {
    const plan = buildSession(rankCandidates(pool(), ctx), 25, signals, cfg);
    const subjects = new Set(plan.items.map((i) => i.candidate.subcategoryId));
    expect(subjects.size).toBeGreaterThanOrEqual(3);
    const sql = plan.items.filter((i) => i.candidate.subcategoryId === "sub-sql").length;
    expect(sql).toBeLessThanOrEqual(Math.ceil(25 * cfg.selection.maxPerSubcategoryShare));
  });

  it("hands unused slots to other strategies when one has no candidates", () => {
    const onlyNew = pool().filter((c) => c.subcategoryId === "sub-net");
    const plan = buildSession(rankCandidates(onlyNew, ctx), 8, signals, cfg);
    expect(plan.items).toHaveLength(8);
  });

  it("returns what exists when the bank is smaller than the request", () => {
    const few = pool().slice(0, 4);
    expect(buildSession(rankCandidates(few, ctx), 25, signals, cfg).items).toHaveLength(4);
  });

  it("works with an empty learning history (new user)", () => {
    const empty = buildContext([], NOW, cfg);
    const plan = buildSession(rankCandidates(pool(), empty), 10, { hasHistory: false, hasWeak: false, hasDue: false, weakShare: 0, coverage: 0 }, cfg);
    expect(plan.items).toHaveLength(10);
    expect(plan.requested.explore).toBe(10);
    expect(new Set(plan.items.map((i) => i.candidate.subcategoryId)).size).toBeGreaterThan(1);
  });

  it("different users with different histories get different sessions", () => {
    const other = buildContext([assessAt(row("SUBCATEGORY", "sub-net", stateWith({ mastery: 0.15, attempts: 20 })), NOW)], NOW, cfg);
    const cands = pool();
    const a = buildSession(rankCandidates(cands, ctx), 10, signals, cfg, { random: () => 0.5 });
    const b = buildSession(rankCandidates(cands, other), 10, signals, cfg, { random: () => 0.5 });
    const netShare = (p: typeof a) => p.items.filter((i) => i.candidate.subcategoryId === "sub-net").length;
    expect(netShare(b)).toBeGreaterThan(netShare(a));
  });

  it("every item carries an explanation", () => {
    const plan = buildSession(rankCandidates(pool(), ctx), 10, signals, cfg);
    for (const item of plan.items) expect(item.reason.code).toBeTruthy();
  });

  it("avoids putting the same concept twice in a row when it can", () => {
    const plan = buildSession(rankCandidates(pool(), ctx), 25, signals, cfg);
    let adjacent = 0;
    for (let i = 1; i < plan.items.length; i++) if (plan.items[i].conceptKey === plan.items[i - 1].conceptKey) adjacent++;
    expect(adjacent).toBeLessThan(5);
  });
});

import { describe, expect, it } from "vitest";
import { normalizeWeights, parseWeights, resolveConfig } from "./learning.config.js";
import { buildContext, rankCandidates, selectDiverse, scoreCandidate } from "./ranking.js";
import { renderReason } from "./reasons.js";
import { deriveTopics } from "./topics.js";
import { examRelevance } from "./exam-relevance.js";
import { assessAt, candidate, cfg, daysAfter, play, row, stateWith, T0 } from "./learning-fixtures.js";

const NOW = daysAfter(T0, 10);
const ctxFor = (rows: ReturnType<typeof row>[], config = cfg) =>
  buildContext(rows.map((r) => assessAt(r, NOW)), NOW, config);

describe("configuration", () => {
  it("defaults to 45 / 25 / 15 / 15", () => {
    expect(cfg.weights).toEqual({ weakness: 0.45, revision: 0.25, novelty: 0.15, relevance: 0.15 });
  });
  it("normalises custom weights so they sum to 1", () => {
    const w = normalizeWeights({ weakness: 2, revision: 1, novelty: 1, relevance: 0 });
    expect(w.weakness + w.revision + w.novelty + w.relevance).toBeCloseTo(1);
    expect(w.weakness).toBeCloseTo(0.5);
  });
  it("rejects invalid weights", () => {
    expect(() => normalizeWeights({ weakness: -1, revision: 1, novelty: 1, relevance: 1 })).toThrow();
    expect(() => normalizeWeights({ weakness: 0, revision: 0, novelty: 0, relevance: 0 })).toThrow();
    expect(() => parseWeights("speed=1")).toThrow();
  });
  it("parses LEARNING_WEIGHTS and applies it", () => {
    const config = resolveConfig({ weights: { ...parseWeights("weakness=1,revision=1,novelty=0,relevance=0") } as never });
    expect(config.weights.weakness).toBeCloseTo(0.5);
    expect(parseWeights("")).toBeUndefined();
  });
  it("weights are configurable and change the ranking", () => {
    const rows = [row("SUBCATEGORY", "sub-java", stateWith({ mastery: 0.2, attempts: 12 }))];
    const weak = candidate({ id: "weak", subcategoryId: "sub-java" });
    const other = candidate({ id: "other", subcategoryId: "sub-new", subcategorySlug: "new" });
    const normal = rankCandidates([weak, other], ctxFor(rows));
    expect(normal[0].candidate.id).toBe("weak");
    const noveltyOnly = resolveConfig({ weights: { weakness: 0, revision: 0, novelty: 1, relevance: 0 } });
    const swapped = rankCandidates([weak, other], ctxFor(rows, noveltyOnly));
    expect(swapped[0].candidate.id).toBe("other");
  });
});

describe("scoring", () => {
  const rows = [
    row("SUBCATEGORY", "sub-sql", stateWith({ mastery: 0.25, attempts: 15 })),
    row("SUBCATEGORY", "sub-java", stateWith({ mastery: 0.99, attempts: 15, nextReviewAt: daysAfter(T0, 60) })),
  ];

  it("keeps every factor and the priority within 0..1", () => {
    const ctx = ctxFor(rows);
    for (const c of [
      candidate({ subcategoryId: "sub-sql", progress: { timesSeen: 9, timesCorrect: 0, lastAnsweredAt: T0, lastWasCorrect: false, inMistakes: true } }),
      candidate({ subcategoryId: "sub-java", source: "PAST_EXAM", examYear: 2022 }),
      candidate({ subcategoryId: "unknown" }),
    ]) {
      const s = scoreCandidate(c, ctx);
      for (const v of [...Object.values(s.factors), s.priority, s.adjusted]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it("is the weighted sum of the four factors", () => {
    const s = scoreCandidate(candidate({ subcategoryId: "sub-sql" }), ctxFor(rows));
    const f = s.factors;
    expect(s.priority).toBeCloseTo(0.45 * f.weakness + 0.25 * f.revision + 0.15 * f.novelty + 0.15 * f.relevance, 6);
  });

  it("ranks a weak subject above a strong one", () => {
    const ranked = rankCandidates(
      [candidate({ id: "java", subcategoryId: "sub-java" }), candidate({ id: "sql", subcategoryId: "sub-sql", subcategorySlug: "sql", categorySlug: "dev" })],
      ctxFor(rows),
    );
    expect(ranked[0].candidate.id).toBe("sql");
    expect(ranked[0].bucket).toBe("weak");
  });

  it("gives overdue revisions a higher urgency than not-due ones", () => {
    const due = row("TOPIC", "sub-x", { ...play("1111"), nextReviewAt: daysAfter(T0, 2) }, { topic: "joins" });
    const notDue = row("TOPIC", "sub-x", { ...play("1111"), nextReviewAt: daysAfter(T0, 40) }, { topic: "indexes" });
    const ctx = ctxFor([due, notDue]);
    const a = scoreCandidate(candidate({ subcategoryId: "sub-x", topics: ["joins"] }), ctx);
    const b = scoreCandidate(candidate({ subcategoryId: "sub-x", topics: ["indexes"] }), ctx);
    expect(a.factors.revision).toBeGreaterThan(b.factors.revision);
    expect(b.factors.revision).toBe(0);
    expect(a.bucket).toBe("spaced");
  });

  it("a question missed before returns after a day", () => {
    const missed = candidate({ progress: { timesSeen: 1, timesCorrect: 0, lastAnsweredAt: daysAfter(NOW, -3), lastWasCorrect: false, inMistakes: true } });
    const s = scoreCandidate(missed, ctxFor([]));
    expect(s.factors.revision).toBeGreaterThan(0.5);
    expect(s.bucket).toBe("weak");
  });

  it("prefers unseen questions and unmet topics for novelty", () => {
    const rowsX = [row("TOPIC", "sub-x", play("11111111"), { topic: "known" })];
    const ctx = ctxFor(rowsX);
    const fresh = scoreCandidate(candidate({ subcategoryId: "sub-x", topics: ["new"] }), ctx);
    const known = scoreCandidate(candidate({ subcategoryId: "sub-x", topics: ["known"], progress: { timesSeen: 3, timesCorrect: 3, lastAnsweredAt: daysAfter(NOW, -20), lastWasCorrect: true, inMistakes: false } }), ctx);
    expect(fresh.factors.novelty).toBeGreaterThan(known.factors.novelty);
  });

  it("holds back mastered topics that are not due", () => {
    const ctx = ctxFor(rows);
    const mastered = scoreCandidate(candidate({ subcategoryId: "sub-java" }), ctx);
    expect(mastered.modifiers.mastered).toBe(cfg.selection.masteredPenalty);
  });

  it("skips questions answered a moment ago", () => {
    const s = scoreCandidate(
      candidate({ progress: { timesSeen: 1, timesCorrect: 1, lastAnsweredAt: daysAfter(NOW, -0.01), lastWasCorrect: true, inMistakes: false } }),
      ctxFor([]),
    );
    expect(s.modifiers.recentlyAnswered).toBeLessThan(0.1);
  });

  it("weights thin data towards neutral instead of calling the topic weak", () => {
    const thin = ctxFor([row("SUBCATEGORY", "sub-java", play("0"))]);
    expect(scoreCandidate(candidate({ subcategoryId: "sub-java" }), thin).factors.weakness).toBeLessThan(0.6);
  });
});

describe("exam relevance", () => {
  it("rates verified past-exam questions above original ones on the same subject", () => {
    const base = { categorySlug: "databases", subcategorySlug: "sql" };
    expect(examRelevance({ ...base, source: "PAST_EXAM" })).toBeGreaterThan(examRelevance({ ...base, source: "ORIGINAL" }));
    expect(examRelevance({ ...base, source: "PAST_EXAM" })).toBeLessThanOrEqual(1);
  });
  it("falls back to the category, then to a neutral default", () => {
    expect(examRelevance({ categorySlug: "networks", subcategorySlug: "unknown", source: "ORIGINAL" })).toBe(0.8);
    expect(examRelevance({ categorySlug: "unknown", subcategorySlug: "unknown", source: "ORIGINAL" })).toBe(0.5);
  });
  it("the candidate keeps its source so the UI can tell past exams from practice questions", () => {
    const s = scoreCandidate(candidate({ source: "PAST_EXAM", examYear: 2022 }), ctxFor([]));
    expect(s.candidate.source).toBe("PAST_EXAM");
  });
});

describe("diversity and duplicates", () => {
  const many = (n: number, topic: string, sub = "sub-java") =>
    Array.from({ length: n }, () => candidate({ subcategoryId: sub, topics: [topic] }));

  it("never returns the same question twice", () => {
    const c = candidate({ id: "dup" });
    const ranked = rankCandidates([c, c, c, candidate()], ctxFor([]));
    const picked = selectDiverse(ranked, 4, cfg);
    expect(new Set(picked.map((p) => p.candidate.id)).size).toBe(picked.length);
  });

  it("excludes ids the client already has", () => {
    const list = [candidate({ id: "a" }), candidate({ id: "b" })];
    const picked = selectDiverse(rankCandidates(list, ctxFor([])), 2, cfg, ["a"]);
    expect(picked.map((p) => p.candidate.id)).toEqual(["b"]);
  });

  it("does not let one topic take over when alternatives exist", () => {
    const pool = [...many(30, "joins"), ...many(5, "indexes"), ...many(5, "views"), ...many(5, "triggers", "sub-other")];
    const picked = selectDiverse(rankCandidates(pool, ctxFor([])), 12, cfg);
    const joins = picked.filter((p) => p.candidate.topics[0] === "joins").length;
    expect(joins).toBeLessThanOrEqual(Math.ceil(12 * cfg.selection.maxPerTopicShare));
    expect(picked).toHaveLength(12);
  });

  it("relaxes the limits rather than returning fewer questions than exist", () => {
    const picked = selectDiverse(rankCandidates(many(10, "joins"), ctxFor([])), 10, cfg);
    expect(picked).toHaveLength(10);
  });
});

describe("explanations", () => {
  const ctx = ctxFor([
    row("SUBCATEGORY", "sub-sql", stateWith({ mastery: 0.6, attempts: 12 }), {}),
    row("TOPIC", "sub-sql", play("1001001010"), { topic: "joins" }),
  ]);

  it("explains a recurring weakness", () => {
    const s = scoreCandidate(candidate({ subcategoryId: "sub-sql", subcategoryName: "SQL", topics: ["joins"] }), ctx);
    expect(s.reason.code).toBe("struggle_topic");
    expect(renderReason(s.reason, "en")).toBe("Recommended because you frequently struggle with joins.");
  });

  it("explains an unexplored topic and an unexplored area", () => {
    const unseen = scoreCandidate(candidate({ subcategoryId: "sub-sql", subcategoryName: "SQL", topics: ["views"] }), ctx);
    expect(unseen.reason.code).toBe("new_topic");
    expect(renderReason(unseen.reason, "en")).toBe("You haven't explored this topic yet.");
    const area = scoreCandidate(candidate({ subcategoryId: "sub-zz", subcategoryName: "Networks" }), ctx);
    expect(area.reason.code).toBe("new_area");
  });

  it("explains overdue revision with the number of days, in both languages", () => {
    const due = row("TOPIC", "sub-x", { ...play("1111"), lastPracticedAt: daysAfter(NOW, -7), nextReviewAt: daysAfter(NOW, -1) }, { topic: "recursion" });
    const s = scoreCandidate(candidate({ subcategoryId: "sub-x", topics: ["recursion"] }), ctxFor([due]));
    expect(renderReason(s.reason, "en")).toBe("You haven't practiced recursion for 7 days.");
    expect(renderReason(s.reason, "fr")).toContain("depuis 7 jours");
  });

  it("explains a difficulty increase when the learner is improving", () => {
    const improving = row("SUBCATEGORY", "sub-java", { ...play("111111"), nextReviewAt: daysAfter(NOW, 30) });
    const s = scoreCandidate(candidate({ subcategoryId: "sub-java", subcategoryName: "Java", difficulty: "HARD" }), ctxFor([improving]));
    expect(renderReason(s.reason, "en")).toBe("You are improving in Java. Let's increase the difficulty.");
  });

  it("reasons never mention answers", () => {
    for (const code of ["struggle_topic", "low_mastery", "overdue_revision", "difficulty_up", "difficulty_down", "new_topic", "new_area", "retention", "explore"] as const) {
      const text = renderReason({ code, params: { topic: "joins", subcategory: "SQL", days: 3 } }, "en");
      expect(text.toLowerCase()).not.toContain("correct answer");
    }
  });
});

describe("topics", () => {
  it("drops format tags and tags that repeat the subject", () => {
    expect(deriveTopics(["sql", "joins", "code-output", "basics"], "sql", "databases")).toEqual(["joins"]);
    expect(deriveTopics(["complexity", "sorting", "algorithms"], "algorithms-complexity", "algorithms")).toEqual(["sorting"]);
    expect(deriveTopics([], "sql")).toEqual([]);
  });
});

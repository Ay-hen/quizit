import { describe, expect, it } from "vitest";
import {
  planSession,
  recommend,
  loadRecommendationInputs,
  type CandidateRow,
  type ProgressRow,
  type RecommendationDb,
} from "./recommendations.service.js";
import { recordGradedAnswers, type LearningDb, type MasteryRecord } from "./learning-profile.service.js";
import { daysAfter, T0 } from "./learning-fixtures.js";

// A small bank: SQL (6 questions on 3 topics), Java (4), TCP/IP (4), 1 past-exam question.
function bank(): CandidateRow[] {
  const mk = (id: string, sub: string, cat: string, topics: string[], difficulty: "EASY" | "MEDIUM" | "HARD" = "MEDIUM", extra: Partial<CandidateRow> = {}): CandidateRow => ({
    id,
    code: id.toUpperCase(),
    difficulty,
    source: "ORIGINAL",
    examYear: null,
    tags: [sub.split("-")[0], ...topics],
    subcategoryId: `sub-${sub}`,
    subcategory: { slug: sub, categoryId: `cat-${cat}`, category: { slug: cat } },
    ...extra,
  });
  return [
    ...["joins", "joins", "joins", "null", "null", "group-by"].map((t, i) => mk(`sql${i}`, "sql", "databases", [t], i % 3 === 0 ? "EASY" : "MEDIUM")),
    ...["loops", "loops", "classes", "classes"].map((t, i) => mk(`java${i}`, "java", "dev", [t])),
    ...["tcp", "udp", "osi", "routing"].map((t, i) => mk(`net${i}`, "tcp-ip-osi", "networks", [t], "HARD")),
    mk("past1", "sql", "databases", ["joins"], "MEDIUM", { source: "PAST_EXAM", examYear: 2022 }),
  ];
}

type Db = RecommendationDb & { masteryStore: Map<string, MasteryRecord>; selects: unknown[] };

function fakeDb(opts: { progress?: ProgressRow[]; masteries?: MasteryRecord[] } = {}): Db {
  const masteryStore = new Map((opts.masteries ?? []).map((m) => [m.scopeKey, m]));
  const selects: unknown[] = [];
  const rows = bank();
  const db = {
    masteryStore,
    selects,
    question: {
      findMany: async (args: { where: { id?: { in: string[] }; subcategory?: { slug?: string; category?: { slug: string } } }; select: unknown }) => {
        if (args.where.id) {
          selects.push(args.select);
          return args.where.id.in.map((id) => ({
            id,
            code: id.toUpperCase(),
            difficulty: "MEDIUM",
            tags: ["x"],
            translations: [{ locale: "fr", text: `Texte ${id}` }],
            options: [1, 2, 3, 4].map((p) => ({ id: `${id}-o${p}`, position: p, translations: [{ locale: "fr", text: `Option ${p}` }] })),
            subcategory: { slug: "sql", translations: [{ locale: "fr", name: "SQL" }], category: { slug: "databases", translations: [{ locale: "fr", name: "Bases de données" }] } },
          }));
        }
        const filter = args.where.subcategory;
        return rows.filter((r) => !filter?.category || r.subcategory.category.slug === filter.category.slug);
      },
    },
    userProgress: { findMany: async () => opts.progress ?? [] },
    userTopicMastery: { findMany: async () => [...masteryStore.values()] },
    category: {
      findMany: async () => [
        { id: "cat-databases", slug: "databases", sortOrder: 1, translations: [{ locale: "fr", name: "Bases de données" }], subcategories: [{ id: "sub-sql", slug: "sql", translations: [{ locale: "fr", name: "SQL" }] }] },
        { id: "cat-dev", slug: "dev", sortOrder: 2, translations: [{ locale: "fr", name: "Développement" }], subcategories: [{ id: "sub-java", slug: "java", translations: [{ locale: "fr", name: "Java" }] }] },
        { id: "cat-networks", slug: "networks", sortOrder: 3, translations: [{ locale: "fr", name: "Réseaux" }], subcategories: [{ id: "sub-tcp-ip-osi", slug: "tcp-ip-osi", translations: [{ locale: "fr", name: "TCP/IP et OSI" }] }] },
      ],
    },
  };
  return db as unknown as Db;
}

/** Plays answers into a fake learning store, the way the exam service does. */
async function learn(db: Db, answers: { id: string; correct: boolean; day: number }[]) {
  const metas = new Map(bank().map((b) => [b.id, b]));
  const learning: LearningDb = {
    $queryRaw: async () => [],
    question: { findMany: async (a) => (a as { where: { id: { in: string[] } } }).where.id.in.map((id) => metas.get(id)!) },
    userTopicMastery: {
      findMany: async (a) => [...db.masteryStore.values()].filter((r) => (a as { where: { scopeKey: { in: string[] } } }).where.scopeKey.in.includes(r.scopeKey)),
      upsert: async (a) => {
        const x = a as { where: { userId_scopeKey: { scopeKey: string } }; create: MasteryRecord; update: Partial<MasteryRecord> };
        db.masteryStore.set(x.where.userId_scopeKey.scopeKey, { ...(db.masteryStore.get(x.where.userId_scopeKey.scopeKey) ?? x.create), ...x.update });
      },
    },
  };
  for (const a of answers) await recordGradedAnswers(learning, "u1", [{ questionId: a.id, correct: a.correct, at: daysAfter(T0, a.day) }]);
}

const NOW = daysAfter(T0, 20);
const ids = (r: { items: { question: { id: string } }[] }) => r.items.map((i) => i.question.id);

describe("new user (empty learning history)", () => {
  it("gets a varied, non-personalised starter set with explanations", async () => {
    const result = await recommend("u1", { count: 8, locale: "fr", now: NOW }, fakeDb());
    expect(result.items).toHaveLength(8);
    expect(result.personalized).toBe(false);
    expect(result.mix.requested).toEqual({ weak: 0, spaced: 0, unseen: 0, explore: 8 });
    expect(result.items.map((i) => i.reason.code)).toContain("new_area");
    for (const item of result.items) expect(item.reason.text.length).toBeGreaterThan(5);
    const subjects = new Set(ids(result).map((id) => id.replace(/\d+$/, "")));
    expect(subjects.size).toBeGreaterThan(1);
  });
});

describe("personalisation", () => {
  it("prioritises a weak subject for a user who keeps failing it", async () => {
    const db = fakeDb();
    await learn(db, [
      ...[0, 1, 2, 3, 4, 5].map((d) => ({ id: "sql0", correct: false, day: d })),
      ...[0, 1, 2, 3, 4, 5].map((d) => ({ id: "java0", correct: true, day: d })),
    ]);
    const result = await recommend("u1", { count: 8, locale: "fr", now: NOW, random: () => 0.5 }, db);
    expect(result.personalized).toBe(true);
    const sql = ids(result).filter((id) => id.startsWith("sql") || id === "past1").length;
    const java = ids(result).filter((id) => id.startsWith("java")).length;
    // the weak subject leads, but is capped at half the session so exploration still happens
    expect(sql).toBeGreaterThanOrEqual(java);
    expect(sql).toBeLessThanOrEqual(4);
    expect(result.items.filter((i) => i.bucket === "weak").every((i) => /^(sql|past1)/.test(i.question.id))).toBe(true);
    expect(ids(result).some((id) => id.startsWith("net"))).toBe(true);
  });

  it("two users with different histories get different recommendations", async () => {
    const weakInSql = fakeDb();
    await learn(weakInSql, [0, 1, 2, 3, 4, 5].map((d) => ({ id: "sql0", correct: false, day: d })));
    const weakInNet = fakeDb();
    const metasNet = [0, 1, 2, 3, 4, 5].map((d) => ({ id: "net0", correct: false, day: d }));
    await learn(weakInNet, metasNet);
    const a = await recommend("u1", { count: 6, locale: "fr", now: NOW, random: () => 0.5 }, weakInSql);
    const b = await recommend("u2", { count: 6, locale: "fr", now: NOW, random: () => 0.5 }, weakInNet);
    const count = (r: typeof a, prefix: string) => ids(r).filter((id) => id.startsWith(prefix)).length;
    expect(count(a, "sql")).toBeGreaterThan(count(b, "sql"));
    expect(count(b, "net")).toBeGreaterThan(count(a, "net"));
  });

  it("brings a missed question back with an explanation", async () => {
    const db = fakeDb({ progress: [{ questionId: "java1", timesSeen: 1, timesCorrect: 0, lastAnsweredAt: daysAfter(NOW, -4), lastWasCorrect: false, inMistakes: true }] });
    const inputs = await loadRecommendationInputs(db, "u1", { locale: "fr" });
    const plan = planSession(inputs, { count: 5, now: NOW, random: () => 0.5 });
    const item = plan.items.find((i) => i.candidate.id === "java1");
    expect(item).toBeTruthy();
    expect(item!.bucket).toBe("weak");
    expect(item!.reason.code).toBe("struggle_topic");
  });

  it("explains overdue revisions and adapts difficulty after improvement", async () => {
    const db = fakeDb();
    await learn(db, [0, 1, 2, 3, 4, 5].map((d) => ({ id: `java${d % 2}`, correct: true, day: d })));
    const result = await recommend("u1", { count: 12, locale: "en", now: NOW, random: () => 0.5 }, db);
    const texts = result.items.map((i) => i.reason.text);
    expect(texts.some((t) => t.includes("haven't practiced") || t.includes("increase the difficulty"))).toBe(true);
  });
});

describe("legacy users (history before the profile existed)", () => {
  it("are not treated as new: their missed questions come back", async () => {
    const db = fakeDb({ progress: [{ questionId: "java1", timesSeen: 2, timesCorrect: 0, lastAnsweredAt: daysAfter(NOW, -4), lastWasCorrect: false, inMistakes: true }] });
    const result = await recommend("u1", { count: 5, locale: "fr", now: NOW, random: () => 0.5 }, db);
    expect(result.personalized).toBe(true);
    expect(ids(result)).toContain("java1");
  });
});

describe("duplicates and diversity", () => {
  it("never repeats a question in a session", async () => {
    const result = await recommend("u1", { count: 15, locale: "fr", now: NOW }, fakeDb());
    expect(new Set(ids(result)).size).toBe(ids(result).length);
  });

  it("honours excludeIds so an infinite feed does not repeat itself", async () => {
    const first = await recommend("u1", { count: 5, locale: "fr", now: NOW }, fakeDb());
    const second = await recommend("u1", { count: 5, locale: "fr", now: NOW, excludeIds: ids(first) }, fakeDb());
    expect(ids(second).filter((id) => ids(first).includes(id))).toEqual([]);
  });

  it("applies a category filter", async () => {
    const result = await recommend("u1", { count: 5, locale: "fr", now: NOW, category: "networks" }, fakeDb());
    expect(ids(result).every((id) => id.startsWith("net"))).toBe(true);
  });
});

describe("past exam questions", () => {
  it("are labelled as such, original questions are not", async () => {
    const result = await recommend("u1", { count: 15, locale: "fr", now: NOW }, fakeDb());
    const past = result.items.find((i) => i.question.id === "past1");
    const original = result.items.find((i) => i.question.id !== "past1");
    expect(past?.source).toBe("past_exam");
    expect(past?.examYear).toBe(2022);
    expect(original?.source).toBe("original");
    expect(original?.examYear).toBeNull();
  });
});

describe("correct answer protection", () => {
  it("never selects or returns correct answers or explanations", async () => {
    const db = fakeDb();
    await learn(db, [{ id: "sql0", correct: false, day: 1 }]);
    const result = await recommend("u1", { count: 10, locale: "fr", now: NOW }, db);
    const text = JSON.stringify(result);
    for (const forbidden of ["isCorrect", "correctOptionId", "explanation", "correct_option"]) {
      expect(text.includes(forbidden)).toBe(false);
    }
    // the query that loads the question text does not even ask for them
    const selected = JSON.stringify(db.selects);
    expect(selected.includes("isCorrect")).toBe(false);
    expect(selected.includes("explanation")).toBe(false);
  });

  it("returns every item with explainable scoring in 0..1", async () => {
    const result = await recommend("u1", { count: 6, locale: "fr", now: NOW }, fakeDb());
    for (const item of result.items) {
      for (const v of [item.score.priority, ...Object.values(item.score.factors)]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect(result.weights.weakness).toBeCloseTo(0.45);
  });
});

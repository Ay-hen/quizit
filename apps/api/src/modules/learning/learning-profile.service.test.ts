import { describe, expect, it } from "vitest";
import {
  applyAnswers,
  recordGradedAnswers,
  recordToState,
  type LearningDb,
  type MasteryRecord,
  type QuestionMeta,
  type ScopeStates,
} from "./learning-profile.service.js";
import { rebuildProfile, replayHistory, toGradedAnswer, type RebuildDb, type ReplayAnswerRow } from "./profile-rebuild.js";
import { masteryOverTime } from "./analytics.service.js";
import { cfg, daysAfter, T0 } from "./learning-fixtures.js";

const SQL_JOINS: QuestionMeta = {
  id: "q-join",
  difficulty: "MEDIUM",
  tags: ["sql", "joins", "code-output"],
  subcategoryId: "sub-sql",
  subcategory: { slug: "sql", categoryId: "cat-db", category: { slug: "databases" } },
};
const SQL_NULL: QuestionMeta = { ...SQL_JOINS, id: "q-null", difficulty: "EASY", tags: ["sql", "null"] };
const NET: QuestionMeta = {
  id: "q-net",
  difficulty: "HARD",
  tags: ["tcp"],
  subcategoryId: "sub-net",
  subcategory: { slug: "tcp-ip-osi", categoryId: "cat-net", category: { slug: "networks" } },
};
const QUESTIONS = [SQL_JOINS, SQL_NULL, NET];

function fakeDb(seed: MasteryRecord[] = []) {
  const store = new Map<string, MasteryRecord>(seed.map((r) => [r.scopeKey, r]));
  const calls = { locks: 0, upserts: 0, questionReads: 0 };
  const db: LearningDb = {
    $queryRaw: async () => {
      calls.locks++;
      return [];
    },
    question: {
      findMany: async (args) => {
        calls.questionReads++;
        const ids = (args as { where: { id: { in: string[] } } }).where.id.in;
        return QUESTIONS.filter((q) => ids.includes(q.id));
      },
    },
    userTopicMastery: {
      findMany: async (args) => {
        const keys = (args as { where: { scopeKey: { in: string[] } } }).where.scopeKey.in;
        return [...store.values()].filter((r) => keys.includes(r.scopeKey));
      },
      upsert: async (args) => {
        calls.upserts++;
        const a = args as { where: { userId_scopeKey: { scopeKey: string } }; create: MasteryRecord; update: Partial<MasteryRecord> };
        const key = a.where.userId_scopeKey.scopeKey;
        store.set(key, { ...(store.get(key) ?? a.create), ...a.update });
      },
    },
  };
  return { db, store, calls };
}

const answer = (questionId: string, correct: boolean, at: Date, responseSeconds?: number | null) => ({
  questionId,
  correct,
  at,
  responseSeconds,
});

describe("recordGradedAnswers", () => {
  it("does nothing, not even a query, without answers", async () => {
    const { db, calls } = fakeDb();
    await recordGradedAnswers(db, "u1", []);
    expect(calls.locks + calls.questionReads + calls.upserts).toBe(0);
  });

  it("updates category, subcategory and topic rows (format and subject tags are not topics)", async () => {
    const { db, store } = fakeDb();
    await recordGradedAnswers(db, "u1", [answer("q-join", true, T0)]);
    expect([...store.keys()].sort()).toEqual([
      "category:cat-db",
      "subcategory:sub-sql",
      "topic:sub-sql:joins",
    ]);
    for (const row of store.values()) {
      expect(row.attempts).toBe(1);
      expect(row.correct).toBe(1);
      expect(row.mastery).toBeGreaterThan(0.5);
      expect(row.mediumAttempts).toBe(1);
    }
    expect(store.get("topic:sub-sql:joins")).toMatchObject({ scope: "TOPIC", topic: "joins", subcategoryId: "sub-sql", model: "ewma-v1" });
  });

  it("records a wrong answer as incorrect and lowers mastery", async () => {
    const { db, store } = fakeDb();
    await recordGradedAnswers(db, "u1", [answer("q-join", false, T0)]);
    const row = store.get("subcategory:sub-sql")!;
    expect([row.attempts, row.correct, row.recentOutcomes]).toEqual([1, 0, "0"]);
    expect(row.mastery).toBeLessThan(0.5);
  });

  it("takes the per-user lock once and reads the questions once, whatever the batch size", async () => {
    const { db, calls } = fakeDb();
    await recordGradedAnswers(db, "u1", [answer("q-join", true, T0), answer("q-null", false, T0), answer("q-net", true, T0)]);
    expect(calls.locks).toBe(1);
    expect(calls.questionReads).toBe(1);
    // rows touched, each written once: cat-db, sub-sql, topic joins, topic null, cat-net, sub-net
    // ("tcp" is part of the subject slug tcp-ip-osi, so it is not a separate topic)
    expect(calls.upserts).toBe(6);
  });

  it("counts each answer once: a batch (after submission) equals the same answers one by one (immediate)", async () => {
    const stream = [
      answer("q-join", true, T0),
      answer("q-null", false, daysAfter(T0, 1)),
      answer("q-join", false, daysAfter(T0, 2)),
      answer("q-net", true, daysAfter(T0, 3)),
    ];
    const batch = fakeDb();
    await recordGradedAnswers(batch.db, "u1", stream);
    const oneByOne = fakeDb();
    for (const a of stream) await recordGradedAnswers(oneByOne.db, "u1", [a]);
    expect([...batch.store.entries()]).toEqual([...oneByOne.store.entries()]);
    expect(batch.store.get("category:cat-db")!.attempts).toBe(3);
  });

  it("applies a batch in chronological order, whatever order it is given in", async () => {
    const a = fakeDb();
    await recordGradedAnswers(a.db, "u1", [answer("q-join", true, T0), answer("q-join", false, daysAfter(T0, 1))]);
    const b = fakeDb();
    await recordGradedAnswers(b.db, "u1", [answer("q-join", false, daysAfter(T0, 1)), answer("q-join", true, T0)]);
    expect(a.store.get("topic:sub-sql:joins")!.recentOutcomes).toBe("10");
    expect(b.store.get("topic:sub-sql:joins")!.recentOutcomes).toBe("10");
  });

  it("continues from the stored state instead of starting over", async () => {
    const { db, store } = fakeDb();
    await recordGradedAnswers(db, "u1", [answer("q-join", true, T0)]);
    await recordGradedAnswers(db, "u1", [answer("q-join", true, daysAfter(T0, 2))]);
    expect(store.get("topic:sub-sql:joins")!.attempts).toBe(2);
    expect(store.get("topic:sub-sql:joins")!.consecutiveCorrect).toBe(2);
  });

  it("keeps response times only when given", async () => {
    const { db, store } = fakeDb();
    await recordGradedAnswers(db, "u1", [answer("q-join", true, T0, 14), answer("q-join", true, daysAfter(T0, 1), null)]);
    const row = store.get("topic:sub-sql:joins")!;
    expect([row.timedAttempts, row.responseTimeSeconds, row.attempts]).toEqual([1, 14, 2]);
  });

  it("skips answers whose question no longer exists", async () => {
    const { db, store } = fakeDb();
    await recordGradedAnswers(db, "u1", [answer("ghost", true, T0)]);
    expect(store.size).toBe(0);
  });

  it("a topic starts at the prior and a single wrong answer is not a verdict", async () => {
    const { db, store } = fakeDb();
    await recordGradedAnswers(db, "u1", [answer("q-null", false, T0)]);
    expect(recordToState(store.get("topic:sub-sql:null")!).attempts).toBe(1);
    expect(store.get("topic:sub-sql:null")!.mastery).toBeGreaterThan(0.2);
  });
});

describe("rebuilding from history", () => {
  const row = (
    questionId: string,
    isCorrect: boolean | null,
    day: number,
    mode: "IMMEDIATE" | "AFTER_SUBMISSION",
    seconds: number | null = null,
  ): ReplayAnswerRow => ({
    questionId,
    isCorrect,
    answeredAt: daysAfter(T0, day),
    timeSpentSeconds: seconds,
    attempt: { correctionMode: mode, submittedAt: daysAfter(T0, day + 0.5) },
  });

  it("grades after-submission answers at submit time and trusts timing only in immediate mode", () => {
    const immediate = toGradedAnswer(row("q-join", true, 1, "IMMEDIATE", 9))!;
    const submitted = toGradedAnswer(row("q-join", true, 1, "AFTER_SUBMISSION", 9))!;
    expect(immediate.at).toEqual(daysAfter(T0, 1));
    expect(immediate.responseSeconds).toBe(9);
    expect(submitted.at).toEqual(daysAfter(T0, 1.5));
    expect(submitted.responseSeconds).toBeNull();
  });

  it("ignores answers that were never graded", () => {
    expect(toGradedAnswer(row("q-join", null, 1, "AFTER_SUBMISSION"))).toBeNull();
  });

  const history = [
    row("q-join", true, 0, "IMMEDIATE", 8),
    row("q-null", false, 1, "IMMEDIATE", 5),
    row("q-join", null, 2, "AFTER_SUBMISSION"), // ungraded: never counted
    row("q-join", false, 3, "AFTER_SUBMISSION"),
    row("q-net", true, 4, "IMMEDIATE"),
  ];

  function rebuildDb() {
    const writes: { deleted: unknown[]; created: { scopeKey: string; attempts: number }[] } = { deleted: [], created: [] };
    const db = {
      userAnswer: { findMany: async () => history },
      question: { findMany: async () => QUESTIONS },
      userTopicMastery: {
        deleteMany: async (a: unknown) => void writes.deleted.push(a),
        createMany: async (a: { data: { scopeKey: string; attempts: number }[] }) => void writes.created.push(...a.data),
      },
      $transaction: async <T>(fn: (tx: RebuildDb) => Promise<T>) => fn(db as unknown as RebuildDb),
    };
    return { db: db as unknown as RebuildDb, writes };
  }

  it("replays only graded answers and replaces the user's rows", async () => {
    const { db, writes } = rebuildDb();
    const result = await rebuildProfile(db, "u1");
    expect(writes.deleted).toHaveLength(1);
    expect(result.rows).toBe(writes.created.length);
    const category = writes.created.find((r) => r.scopeKey === "category:cat-db")!;
    expect(category.attempts).toBe(3); // 4 sql rows minus the ungraded one... q-join x2 + q-null
  });

  it("gives the same profile as recording the same answers live", async () => {
    const live = fakeDb();
    const graded = history.map(toGradedAnswer).filter((a): a is NonNullable<typeof a> => a !== null);
    for (const a of graded) await recordGradedAnswers(live.db, "u1", [a]);
    const states = await replayHistory({ userAnswer: { findMany: async () => history }, question: { findMany: async () => QUESTIONS } }, "u1");
    for (const [key, { state }] of states) {
      expect(state.attempts).toBe(live.store.get(key)!.attempts);
      expect(state.mastery).toBeCloseTo(live.store.get(key)!.mastery, 10);
    }
  });
});

describe("mastery over time", () => {
  it("shows improvement as answers get better", () => {
    const answers = [
      ...[0, 1, 2].map((d) => ({ questionId: "q-join", correct: false, at: daysAfter(T0, d) })),
      ...[5, 6, 7, 8, 9].map((d) => ({ questionId: "q-join", correct: true, at: daysAfter(T0, d) })),
    ];
    const metas = new Map(QUESTIONS.map((q) => [q.id, q]));
    const points = masteryOverTime(
      answers,
      metas,
      [
        { date: "early", at: daysAfter(T0, 3) },
        { date: "late", at: daysAfter(T0, 10) },
      ],
      new Map([["cat-db", "databases"]]),
      cfg,
    );
    expect(points[1].byCategory.databases).toBeGreaterThan(points[0].byCategory.databases);
    expect(points[0].overall).not.toBeNull();
  });

  it("has no value before the first answer", () => {
    const points = masteryOverTime([], new Map(), [{ date: "x", at: T0 }], new Map(), cfg);
    expect(points[0]).toEqual({ date: "x", overall: null, byCategory: {} });
  });
});

describe("applyAnswers", () => {
  it("can be limited to some levels (used by analytics)", () => {
    const states: ScopeStates = new Map();
    applyAnswers(states, [answer("q-join", true, T0)], new Map([[SQL_JOINS.id, SQL_JOINS]]), cfg, { levels: new Set(["CATEGORY"]) });
    expect([...states.keys()]).toEqual(["category:cat-db"]);
  });
});

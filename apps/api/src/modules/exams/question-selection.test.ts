import { describe, expect, it } from "vitest";
import { selectQuestionIds, shuffle } from "./question-selection.js";

// Small deterministic generator so tests are reproducible.
function seeded(seed: number) {
  let state = seed;
  return (max: number) => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state % max;
  };
}

const ids = (n: number, prefix = "q") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe("shuffle", () => {
  it("returns a permutation and does not mutate the input", () => {
    const input = ids(20);
    const copy = [...input];
    const result = shuffle(input, seeded(1));
    expect(input).toEqual(copy);
    expect([...result].sort()).toEqual([...input].sort());
  });

  it("gives different orders for different random sources", () => {
    expect(shuffle(ids(20), seeded(1))).not.toEqual(shuffle(ids(20), seeded(2)));
  });
});

describe("selectQuestionIds", () => {
  it("prefers questions the user has never answered", () => {
    const picked = selectQuestionIds({
      unseenIds: ids(10, "new"),
      seen: ids(10, "old").map((id) => ({ id, lastAnsweredAt: new Date() })),
      count: 10,
      randomInt: seeded(3),
    });
    expect(picked).toHaveLength(10);
    expect(picked.every((id) => id.startsWith("new"))).toBe(true);
  });

  it("never returns duplicates", () => {
    const picked = selectQuestionIds({
      unseenIds: ids(5, "new"),
      seen: ids(5, "old").map((id) => ({ id, lastAnsweredAt: null })),
      count: 10,
      randomInt: seeded(4),
    });
    expect(new Set(picked).size).toBe(picked.length);
    expect(picked).toHaveLength(10);
  });

  it("fills the rest with the least recently answered questions", () => {
    const seen = [
      { id: "recent", lastAnsweredAt: new Date("2026-03-01") },
      { id: "oldest", lastAnsweredAt: new Date("2026-01-01") },
      { id: "middle", lastAnsweredAt: new Date("2026-02-01") },
    ];
    const picked = selectQuestionIds({
      unseenIds: ["fresh"],
      seen,
      count: 3,
      randomInt: seeded(5),
    });
    expect(picked).toEqual(["fresh", "oldest", "middle"]);
  });

  it("returns only what is available when more is requested", () => {
    const picked = selectQuestionIds({
      unseenIds: ids(2, "new"),
      seen: [{ id: "old0", lastAnsweredAt: null }],
      count: 50,
      randomInt: seeded(6),
    });
    expect(picked).toHaveLength(3);
  });

  it("produces a different selection on each call (random unseen pick)", () => {
    const options = { unseenIds: ids(100), seen: [], count: 10 };
    const a = selectQuestionIds({ ...options, randomInt: seeded(10) });
    const b = selectQuestionIds({ ...options, randomInt: seeded(11) });
    expect(a).not.toEqual(b);
  });
});

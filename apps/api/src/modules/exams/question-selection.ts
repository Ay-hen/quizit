import { randomInt as cryptoRandomInt } from "node:crypto";

export type RandomInt = (maxExclusive: number) => number;

/** Fisher-Yates shuffle. Returns a new array. The RNG is injectable for tests. */
export function shuffle<T>(items: readonly T[], randomInt: RandomInt = cryptoRandomInt): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export type SeenQuestion = { id: string; lastAnsweredAt: Date | null };

/**
 * Picks `count` distinct question ids:
 *  1. questions the user has never answered, in random order;
 *  2. if more are needed, previously answered ones, least recently answered first.
 * Never returns duplicates, and never more than are available.
 */
export function selectQuestionIds(input: {
  unseenIds: readonly string[];
  seen: readonly SeenQuestion[];
  count: number;
  randomInt?: RandomInt;
}): string[] {
  const randomInt = input.randomInt ?? cryptoRandomInt;
  const picked = shuffle(input.unseenIds, randomInt).slice(0, input.count);

  if (picked.length < input.count) {
    // Shuffle first so equal timestamps do not always resolve in the same order;
    // Array.prototype.sort is stable.
    const oldestFirst = shuffle(input.seen, randomInt).sort(
      (a, b) => (a.lastAnsweredAt?.getTime() ?? 0) - (b.lastAnsweredAt?.getTime() ?? 0),
    );
    for (const item of oldestFirst) {
      if (picked.length >= input.count) break;
      picked.push(item.id);
    }
  }

  return picked;
}

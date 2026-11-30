import type { LearningConfig } from "./learning.config.js";
import { BUCKETS, DiversePicker, type Bucket, type Scored } from "./ranking.js";

export type MixSignals = {
  /** The user has graded answers. */
  hasHistory: boolean;
  /** At least one candidate belongs to a weak area. */
  hasWeak: boolean;
  /** At least one concept is due for review. */
  hasDue: boolean;
  /** Weak concepts / practiced concepts. */
  weakShare: number;
  /** Practiced subcategories / subcategories that have questions. */
  coverage: number;
};

export type Allocation = Record<Bucket, number>;

/** Splits integer `total` by fractional shares, largest remainder first. Always sums to total. */
export function largestRemainder(total: number, shares: Allocation): Allocation {
  const sum = BUCKETS.reduce((a, b) => a + shares[b], 0) || 1;
  const exact = BUCKETS.map((b) => ({ b, v: (shares[b] / sum) * total }));
  const result = Object.fromEntries(exact.map((e) => [e.b, Math.floor(e.v)])) as Allocation;
  let left = total - BUCKETS.reduce((a, b) => a + result[b], 0);
  for (const e of [...exact].sort((x, y) => y.v - Math.floor(y.v) - (x.v - Math.floor(x.v)))) {
    if (left <= 0) break;
    result[e.b]++;
    left--;
  }
  return result;
}

/**
 * How many questions come from each strategy. For a typical learner and 25 questions it
 * is the initial 12 / 6 / 4 / 3 (weak / spaced repetition / unseen / exploration); it then
 * adapts to the profile:
 *  - no history: pure exploration (nothing is weak or due yet);
 *  - nothing weak: its share goes to revision, new topics and exploration;
 *  - nothing due: the revision share goes to weak topics and new material;
 *  - many weak areas (40%+): weak share +10 points, taken from unseen and exploration;
 *  - low coverage (< 30% of subjects practiced): +8 points for unseen, taken from weak;
 *  - sessions of 5+ always keep at least one exploration question.
 */
export function allocateSession(total: number, s: MixSignals, cfg: LearningConfig): Allocation {
  if (total <= 0) return { weak: 0, spaced: 0, unseen: 0, explore: 0 };
  if (!s.hasHistory) return { weak: 0, spaced: 0, unseen: 0, explore: total };

  const base = cfg.session.base;
  const baseSum = base.weak + base.spaced + base.unseen + base.explore;
  const share: Allocation = {
    weak: base.weak / baseSum,
    spaced: base.spaced / baseSum,
    unseen: base.unseen / baseSum,
    explore: base.explore / baseSum,
  };

  const move = (from: Bucket, amount: number, to: Partial<Record<Bucket, number>>) => {
    const taken = Math.min(share[from], amount);
    share[from] -= taken;
    for (const [bucket, fraction] of Object.entries(to) as [Bucket, number][]) {
      share[bucket] += taken * fraction;
    }
  };

  if (!s.hasWeak) move("weak", share.weak, { spaced: 0.4, unseen: 0.3, explore: 0.3 });
  if (!s.hasDue) {
    move(
      "spaced",
      share.spaced,
      s.hasWeak ? { weak: 0.5, unseen: 0.3, explore: 0.2 } : { unseen: 0.6, explore: 0.4 },
    );
  }
  if (s.hasWeak && s.weakShare >= 0.4) {
    const pool = share.unseen + share.explore;
    const amount = Math.min(0.1, pool);
    if (pool > 0) {
      const fromUnseen = amount * (share.unseen / pool);
      const fromExplore = amount - fromUnseen;
      share.unseen -= fromUnseen;
      share.explore -= fromExplore;
      share.weak += amount;
    }
  }
  if (s.coverage < 0.3) move("weak", 0.08, { unseen: 1 });

  const result = largestRemainder(total, share);
  // Exploration is how hidden gaps are found: even a weak-heavy session of 5+ keeps one slot.
  if (total >= 5 && result.explore === 0 && share.explore > 0) {
    const donor = (["weak", "unseen", "spaced"] as const).reduce((a, b) => (result[b] > result[a] ? b : a));
    if (result[donor] > 1) {
      result[donor]--;
      result.explore++;
    }
  }
  return result;
}

export type SessionPlan = {
  items: Scored[];
  requested: Allocation;
  actual: Allocation;
};

/**
 * Builds an ordered session from ranked candidates.
 * 1. each strategy takes its allocation from its own candidates (best adjusted score;
 *    exploration samples at random weighted by score, to discover gaps);
 * 2. a strategy that cannot fill its share hands the rest to the others, in order;
 * 3. if still short, diversity limits are relaxed, then any candidate is used;
 * 4. the result is interleaved so strategies and concepts do not clump.
 */
export function buildSession(
  ranked: readonly Scored[],
  total: number,
  signals: MixSignals,
  cfg: LearningConfig,
  opts: { random?: () => number; excludeIds?: Iterable<string> } = {},
): SessionPlan {
  const random = opts.random ?? Math.random;
  const requested = allocateSession(total, signals, cfg);
  const picker = new DiversePicker(total, cfg, random, opts.excludeIds);
  const pool = Object.fromEntries(
    BUCKETS.map((b) => [b, ranked.filter((s) => s.bucket === b)]),
  ) as Record<Bucket, Scored[]>;

  const pickFrom = (bucket: Bucket, k: number, relax = false) =>
    picker.pick(pool[bucket], k, { sample: bucket === "explore", relax });

  for (const bucket of BUCKETS) pickFrom(bucket, requested[bucket]);

  for (const bucket of BUCKETS) {
    if (picker.size >= total) break;
    pickFrom(bucket, total - picker.size);
  }
  if (picker.size < total) picker.pick(ranked, total - picker.size, { relax: true });

  const actual: Allocation = { weak: 0, spaced: 0, unseen: 0, explore: 0 };
  for (const s of picker.picked) actual[s.bucket]++;

  return { items: interleave(picker.picked), requested, actual };
}

/** Round-robin over strategies (largest remaining share first), then split adjacent same-concept items. */
export function interleave(items: readonly Scored[]): Scored[] {
  const queues = new Map<Bucket, Scored[]>(BUCKETS.map((b) => [b, items.filter((s) => s.bucket === b)]));
  const totals = new Map([...queues].map(([b, q]) => [b, q.length]));
  const out: Scored[] = [];
  while (out.length < items.length) {
    let best: Bucket | null = null;
    let bestRatio = -1;
    for (const b of BUCKETS) {
      const q = queues.get(b)!;
      if (q.length === 0) continue;
      const ratio = q.length / (totals.get(b) ?? 1);
      if (ratio > bestRatio) {
        best = b;
        bestRatio = ratio;
      }
    }
    out.push(queues.get(best!)!.shift()!);
  }

  for (let i = 1; i < out.length; i++) {
    if (out[i].conceptKey !== out[i - 1].conceptKey) continue;
    const j = out.findIndex(
      (s, k) =>
        k > i &&
        s.conceptKey !== out[i - 1].conceptKey &&
        (i + 1 >= out.length || s.conceptKey !== out[i + 1]?.conceptKey || k === i + 1),
    );
    if (j > i) [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

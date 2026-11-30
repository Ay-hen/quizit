/** Builders shared by the learning tests. Not a test file itself. */
import { resolveConfig, type LearningConfig } from "./learning.config.js";
import {
  applyObservation,
  emptyState,
  type Difficulty,
  type MasteryState,
} from "./learning-state.js";
import { assess, type Assessment, type ProfileRow } from "./weakness.js";
import type { Candidate } from "./ranking.js";
import { subcategoryKey, topicKey, categoryKey, type ScopeLevel } from "./topics.js";

export const cfg: LearningConfig = resolveConfig();
export const T0 = new Date("2026-11-01T10:00:00Z");
export const daysAfter = (base: Date, days: number) => new Date(base.getTime() + days * 86_400_000);

/** Plays a string of results ("1101") against a fresh state, one day apart unless told otherwise. */
export function play(
  results: string,
  opts: { difficulty?: Difficulty; start?: Date; gapDays?: number; from?: MasteryState } = {},
): MasteryState {
  let state = opts.from ?? emptyState(cfg);
  let at = opts.start ?? T0;
  for (const r of results) {
    state = applyObservation(state, { correct: r === "1", difficulty: opts.difficulty ?? "MEDIUM", at }, cfg);
    at = daysAfter(at, opts.gapDays ?? 1);
  }
  return state;
}

/** A state with chosen headline numbers, for tests that do not care how it got there. */
export function stateWith(p: Partial<MasteryState> & { mastery: number; attempts: number }): MasteryState {
  const base = emptyState(cfg);
  return {
    ...base,
    correct: Math.round(p.attempts * p.mastery),
    recentOutcomes: "1".repeat(Math.min(p.attempts, 10)),
    lastPracticedAt: T0,
    ...p,
  };
}

export function row(
  level: ScopeLevel,
  id: string,
  state: MasteryState,
  extra: { topic?: string; categoryId?: string; subcategoryId?: string } = {},
): ProfileRow {
  const subcategoryId = level === "CATEGORY" ? null : (extra.subcategoryId ?? id);
  return {
    level,
    key:
      level === "CATEGORY"
        ? categoryKey(id)
        : level === "SUBCATEGORY"
          ? subcategoryKey(id)
          : topicKey(subcategoryId!, extra.topic!),
    categoryId: extra.categoryId ?? "cat-1",
    subcategoryId,
    topic: level === "TOPIC" ? (extra.topic ?? null) : null,
    state,
  };
}

export const assessAt = (r: ProfileRow, now: Date = T0): Assessment => assess(r, now, cfg);

let counter = 0;
export function candidate(p: Partial<Candidate> & { subcategoryId?: string } = {}): Candidate {
  counter++;
  return {
    id: p.id ?? `q${counter}`,
    code: p.code ?? `Q-${String(counter).padStart(3, "0")}`,
    difficulty: p.difficulty ?? "MEDIUM",
    source: p.source ?? "ORIGINAL",
    examYear: p.examYear ?? null,
    categoryId: p.categoryId ?? "cat-1",
    categorySlug: p.categorySlug ?? "dev",
    subcategoryId: p.subcategoryId ?? "sub-java",
    subcategorySlug: p.subcategorySlug ?? "java",
    subcategoryName: p.subcategoryName ?? "Java",
    topics: p.topics ?? [],
    progress: p.progress ?? null,
  };
}

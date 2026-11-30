import { clamp, type LearningConfig } from "./learning.config.js";
import { difficultyFit, type DifficultyPlan } from "./difficulty-adaptation.js";
import { levelOf, type Difficulty } from "./learning-state.js";
import { subcategoryKey, topicKey, topicLabel } from "./topics.js";
import { revisionUrgency } from "./spaced-repetition.js";
import type { Assessment } from "./weakness.js";
import type { ReasonSpec } from "./reasons.js";
import { examRelevance } from "./exam-relevance.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export type Bucket = "weak" | "spaced" | "unseen" | "explore";
export const BUCKETS: readonly Bucket[] = ["weak", "spaced", "unseen", "explore"];

/** A question the engine may recommend, with what the user already did with it. */
export type Candidate = {
  id: string;
  code: string;
  difficulty: Difficulty;
  source: "ORIGINAL" | "PAST_EXAM";
  examYear: number | null;
  categoryId: string;
  categorySlug: string;
  subcategoryId: string;
  subcategorySlug: string;
  subcategoryName: string;
  topics: string[];
  progress: {
    timesSeen: number;
    timesCorrect: number;
    lastAnsweredAt: Date | null;
    lastWasCorrect: boolean | null;
    inMistakes: boolean;
  } | null;
};

export type Factors = { weakness: number; revision: number; novelty: number; relevance: number };

export type Scored = {
  candidate: Candidate;
  /** The four normalised (0..1) factors of the specification. */
  factors: Factors;
  /** Priority Score = weighted sum of the factors, in 0..1. */
  priority: number;
  modifiers: { difficultyFit: number; mastered: number; recentlyAnswered: number };
  /** priority x modifiers: what the selection sorts by. */
  adjusted: number;
  bucket: Bucket;
  reason: ReasonSpec;
  /** Key of the concept used for diversity limits. */
  conceptKey: string;
};

export type RankingContext = {
  now: Date;
  cfg: LearningConfig;
  /** scopeKey -> assessment. */
  assessments: ReadonlyMap<string, Assessment>;
  practicedSubcategories: ReadonlySet<string>;
};

export function buildContext(
  assessments: readonly Assessment[],
  now: Date,
  cfg: LearningConfig,
): RankingContext {
  const map = new Map<string, Assessment>();
  const practiced = new Set<string>();
  for (const a of assessments) {
    map.set(a.row.key, a);
    if (a.row.level === "SUBCATEGORY" && a.row.state.attempts > 0 && a.row.subcategoryId) {
      practiced.add(a.row.subcategoryId);
    }
  }
  return { now, cfg, assessments: map, practicedSubcategories: practiced };
}

function withData(a: Assessment | undefined): a is Assessment {
  return a !== undefined && a.row.state.attempts > 0;
}

/** Normalised (0..1) factor values for one question, with the rows they come from. */
function computeFactors(c: Candidate, ctx: RankingContext) {
  const { cfg, now } = ctx;
  const topicRows = c.topics
    .map((t) => ctx.assessments.get(topicKey(c.subcategoryId, t)))
    .filter(withData);
  const subRow = ctx.assessments.get(subcategoryKey(c.subcategoryId));
  const rows = [...topicRows, ...(withData(subRow) ? [subRow] : [])];

  // ---- weakness: 1 - mastery, pulled towards neutral (0.5) when data is thin
  let weakness = 0.5;
  if (rows.length > 0) {
    let sum = 0;
    let weights = 0;
    for (const a of rows) {
      const raw = 1 - a.mastery;
      const value = 0.5 + (raw - 0.5) * a.confidence;
      const weight = (a.confidence + 0.05) * (a.row.level === "TOPIC" ? 1.5 : 1);
      sum += value * weight;
      weights += weight;
    }
    weakness = sum / weights;
  }
  const p = c.progress;
  if (p?.inMistakes) weakness += 0.2;
  if (p && p.lastWasCorrect && p.timesCorrect >= 2) weakness *= 0.7;
  weakness = clamp(weakness);

  // ---- revision urgency: the most overdue concept, or a missed question due again
  let revision = 0;
  for (const a of rows) revision = Math.max(revision, a.urgency);
  if (p?.inMistakes && p.lastAnsweredAt) {
    const days = (now.getTime() - p.lastAnsweredAt.getTime()) / DAY_MS;
    if (days >= 1) revision = Math.max(revision, Math.min(0.9, 0.5 + 0.1 * days));
  }

  // ---- novelty: unseen question, in a concept the user has barely met
  const questionNovelty = p && p.timesSeen > 0 ? 0.1 / p.timesSeen : 1;
  let conceptNovelty: number;
  if (c.topics.length > 0) {
    conceptNovelty = Math.max(
      ...c.topics.map((t) => {
        const a = ctx.assessments.get(topicKey(c.subcategoryId, t));
        return 1 - Math.min(1, (a?.row.state.attempts ?? 0) / 8);
      }),
    );
  } else {
    conceptNovelty = 1 - Math.min(1, (subRow?.row.state.attempts ?? 0) / 20);
  }
  const novelty = clamp(0.5 * questionNovelty + 0.5 * conceptNovelty);

  const relevance = examRelevance({
    categorySlug: c.categorySlug,
    subcategorySlug: c.subcategorySlug,
    source: c.source,
  });

  return {
    factors: { weakness, revision: clamp(revision), novelty, relevance },
    topicRows,
    subRow: withData(subRow) ? subRow : undefined,
    rows,
  };
}

/** The row that best describes how the user stands on this question's concept. */
function primaryRow(topicRows: Assessment[], subRow: Assessment | undefined): Assessment | undefined {
  if (topicRows.length > 0) return [...topicRows].sort((a, b) => a.mastery - b.mastery)[0];
  return subRow;
}

export function scoreCandidate(c: Candidate, ctx: RankingContext): Scored {
  const { cfg, now } = ctx;
  const { factors, topicRows, subRow } = computeFactors(c, ctx);
  const w = cfg.weights;
  const priority = clamp(
    w.weakness * factors.weakness +
      w.revision * factors.revision +
      w.novelty * factors.novelty +
      w.relevance * factors.relevance,
  );

  const primary = primaryRow(topicRows, subRow);
  const plan: DifficultyPlan = primary?.plan ?? {
    targetLevel: cfg.difficulty.startLevel,
    pattern: "new",
    reinforceFundamentals: false,
    extraPractice: false,
  };
  const fit = difficultyFit(levelOf(c.difficulty), plan);
  const mastered = primary?.status === "mastered" && factors.revision === 0 ? cfg.selection.masteredPenalty : 1;
  const answeredAt = c.progress?.lastAnsweredAt;
  const recentlyAnswered =
    answeredAt && now.getTime() - answeredAt.getTime() < cfg.selection.recentCooldownHours * HOUR_MS
      ? 0.05
      : 1;

  // ---- bucket
  const hasSubPractice = ctx.practicedSubcategories.has(c.subcategoryId);
  // A due subject alone must not pull never-met topics into the revision bucket: revision
  // means this concept (or this missed question) is due, not just its parent subject.
  let specificRevision = 0;
  for (const a of topicRows) specificRevision = Math.max(specificRevision, a.urgency);
  if (c.topics.length === 0 && subRow) specificRevision = Math.max(specificRevision, subRow.urgency);
  if (c.progress?.inMistakes) specificRevision = Math.max(specificRevision, factors.revision);
  const topicUnmet = c.topics.length === 0 ? !subRow : topicRows.length === 0;
  const isWeak =
    c.progress?.inMistakes === true ||
    (primary !== undefined &&
      (primary.status === "weak" ||
        (primary.status === "developing" && primary.flags.repeatedMistakes)));
  let bucket: Bucket;
  if (isWeak) bucket = "weak";
  else if (specificRevision > 0) bucket = "spaced";
  else if (topicUnmet && hasSubPractice) bucket = "unseen";
  else bucket = "explore";

  const conceptKey =
    primary?.row.level === "TOPIC"
      ? primary.row.key
      : c.topics[0]
        ? topicKey(c.subcategoryId, c.topics[0])
        : subcategoryKey(c.subcategoryId);

  const concept = primary?.row.topic
    ? topicLabel(primary.row.topic)
    : c.topics[0]
      ? topicLabel(c.topics[0])
      : undefined;

  return {
    candidate: c,
    factors,
    priority,
    modifiers: { difficultyFit: fit, mastered, recentlyAnswered },
    adjusted: priority * fit * mastered * recentlyAnswered,
    bucket,
    reason: pickReason({ c, bucket, primary, plan, concept, hasSubPractice, urgency: factors.revision }),
    conceptKey,
  };
}

function pickReason(input: {
  c: Candidate;
  bucket: Bucket;
  primary: Assessment | undefined;
  plan: DifficultyPlan;
  concept: string | undefined;
  hasSubPractice: boolean;
  urgency: number;
}): ReasonSpec {
  const { c, bucket, primary, plan, concept } = input;
  const subcategory = c.subcategoryName;
  const levelUp = plan.pattern === "rising" && levelOf(c.difficulty) >= plan.targetLevel;

  if (bucket === "weak") {
    if (c.progress?.inMistakes || primary?.flags.repeatedMistakes) {
      return { code: "struggle_topic", params: { topic: concept, subcategory } };
    }
    return {
      code: "low_mastery",
      params: { subcategory, mastery: primary ? Math.round(primary.mastery * 100) : undefined },
    };
  }
  if (plan.reinforceFundamentals && levelOf(c.difficulty) <= plan.targetLevel && primary) {
    return { code: "difficulty_down", params: { subcategory } };
  }
  if (levelUp && bucket !== "unseen") return { code: "difficulty_up", params: { subcategory } };
  if (bucket === "spaced") {
    return {
      code: "overdue_revision",
      params: {
        topic: concept,
        subcategory,
        days: Math.max(1, Math.round(primary?.daysSincePractice ?? 1)),
      },
    };
  }
  if (bucket === "unseen") return { code: "new_topic", params: { topic: concept, subcategory } };
  if (!input.hasSubPractice) return { code: "new_area", params: { subcategory } };
  if (primary && (primary.status === "strong" || primary.status === "mastered")) {
    return { code: "retention", params: { subcategory } };
  }
  return { code: "explore", params: {} };
}

/** Scores every candidate. Sorted best first. */
export function rankCandidates(candidates: readonly Candidate[], ctx: RankingContext): Scored[] {
  return candidates.map((c) => scoreCandidate(c, ctx)).sort((a, b) => b.adjusted - a.adjusted);
}

// ---------------------------------------------------------------- selection

/**
 * Greedy picker shared by the whole session: no duplicates, and soft + hard limits per
 * concept and per subcategory so one topic cannot take over.
 */
export class DiversePicker {
  readonly picked: Scored[] = [];
  private readonly ids = new Set<string>();
  private readonly byConcept = new Map<string, number>();
  private readonly bySub = new Map<string, number>();
  private readonly maxConcept: number;
  private readonly maxSub: number;

  constructor(
    private readonly total: number,
    private readonly cfg: LearningConfig,
    private readonly random: () => number = Math.random,
    excludeIds: Iterable<string> = [],
  ) {
    for (const id of excludeIds) this.ids.add(id);
    this.maxConcept = Math.max(2, Math.ceil(total * cfg.selection.maxPerTopicShare));
    this.maxSub = Math.max(3, Math.ceil(total * cfg.selection.maxPerSubcategoryShare));
  }

  get size() {
    return this.picked.length;
  }

  private weight(s: Scored): number {
    const sel = this.cfg.selection;
    return (
      s.adjusted *
      Math.pow(sel.topicRepeatPenalty, this.byConcept.get(s.conceptKey) ?? 0) *
      Math.pow(sel.subcategoryRepeatPenalty, this.bySub.get(s.candidate.subcategoryId) ?? 0)
    );
  }

  private allowed(s: Scored, relax: boolean): boolean {
    if (this.ids.has(s.candidate.id)) return false;
    if (relax) return true;
    return (
      (this.byConcept.get(s.conceptKey) ?? 0) < this.maxConcept &&
      (this.bySub.get(s.candidate.subcategoryId) ?? 0) < this.maxSub
    );
  }

  /** Picks up to `k` from `pool`: best weighted score, or weighted random sampling. */
  pick(pool: readonly Scored[], k: number, opts: { sample?: boolean; relax?: boolean } = {}): Scored[] {
    const taken: Scored[] = [];
    while (taken.length < k && this.picked.length < this.total) {
      const options = pool.filter((s) => this.allowed(s, opts.relax === true));
      if (options.length === 0) break;
      let choice: Scored;
      if (opts.sample) {
        const weights = options.map((s) => this.weight(s) + 0.05);
        let r = this.random() * weights.reduce((a, b) => a + b, 0);
        let index = 0;
        while (index < options.length - 1 && (r -= weights[index]) > 0) index++;
        choice = options[index];
      } else {
        choice = options.reduce((best, s) => (this.weight(s) > this.weight(best) ? s : best));
      }
      this.ids.add(choice.candidate.id);
      this.byConcept.set(choice.conceptKey, (this.byConcept.get(choice.conceptKey) ?? 0) + 1);
      const sub = choice.candidate.subcategoryId;
      this.bySub.set(sub, (this.bySub.get(sub) ?? 0) + 1);
      this.picked.push(choice);
      taken.push(choice);
    }
    return taken;
  }
}

/** Plain top-N with diversity (no buckets): used by the feed when no session mix is wanted. */
export function selectDiverse(
  scored: readonly Scored[],
  count: number,
  cfg: LearningConfig,
  excludeIds: Iterable<string> = [],
): Scored[] {
  const picker = new DiversePicker(count, cfg, Math.random, excludeIds);
  picker.pick(scored, count);
  if (picker.size < count) picker.pick(scored, count - picker.size, { relax: true });
  return picker.picked;
}

export { revisionUrgency };

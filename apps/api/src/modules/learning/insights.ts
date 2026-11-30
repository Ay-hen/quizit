import type { Locale } from "./reasons.js";
import type { Assessment } from "./weakness.js";

export type NamedAssessment = {
  assessment: Assessment;
  name: string;
  categorySlug: string | null;
  subcategorySlug: string | null;
};

export type InsightAction = {
  type: "adaptive_session";
  questionCount: number;
  category?: string;
  subcategory?: string;
};

export type Insight = {
  code:
    | "start"
    | "focus_weak"
    | "declining"
    | "revise_due"
    | "hard_questions"
    | "consistency_low"
    | "streak";
  severity: "info" | "warning" | "positive";
  text: string;
  params: Record<string, string | number>;
  action?: InsightAction;
};

export type InsightInput = {
  hasData: boolean;
  priorityAreas: NamedAssessment[];
  declining: NamedAssessment[];
  needsRevision: NamedAssessment[];
  difficultyGaps: NamedAssessment[];
  consistency: { activeDays: number; totalDays: number; currentStreak: number };
};

const T: Record<Locale, Record<Insight["code"], (p: Record<string, string | number>) => string>> = {
  en: {
    start: () => "Answer a few questions to build your learning profile. A 10-question session is a good start.",
    focus_weak: (p) => `Focus on ${p.name}: your mastery is ${p.mastery}%. A short session targets it first.`,
    declining: (p) => `Your recent results in ${p.name} are slipping. Revisit it soon.`,
    revise_due: (p) => `${p.count} topic(s) are due for revision. A short revision session keeps them from fading.`,
    hard_questions: (p) => `You do well on easy ${p.name} questions but struggle on hard ones. Practice harder questions there.`,
    consistency_low: (p) => `You practiced on ${p.active} of the last ${p.total} days. Short daily sessions help retention more than rare long ones.`,
    streak: (p) => `${p.streak} days in a row. Keep it going.`,
  },
  fr: {
    start: () => "Répondez à quelques questions pour construire votre profil. Une session de 10 questions est un bon début.",
    focus_weak: (p) => `Concentrez-vous sur ${p.name} : votre maîtrise est de ${p.mastery} %. Une courte session le cible en priorité.`,
    declining: (p) => `Vos derniers résultats en ${p.name} baissent. Revoyez-le bientôt.`,
    revise_due: (p) => `${p.count} sujet(s) sont à réviser. Une courte session de révision évite qu'ils ne s'effacent.`,
    hard_questions: (p) => `Vous réussissez les questions faciles de ${p.name} mais pas les difficiles. Travaillez des questions plus dures.`,
    consistency_low: (p) => `Vous avez pratiqué ${p.active} jour(s) sur les ${p.total} derniers. De courtes sessions quotidiennes aident plus la mémorisation que de rares longues sessions.`,
    streak: (p) => `${p.streak} jours d'affilée. Continuez.`,
  },
};

const action = (n: NamedAssessment | null, questionCount = 10): InsightAction => ({
  type: "adaptive_session",
  questionCount,
  ...(n?.categorySlug ? { category: n.categorySlug } : {}),
  ...(n?.subcategorySlug ? { subcategory: n.subcategorySlug } : {}),
});

/** Turns the statistics into advice with a next step, instead of bare numbers. */
export function buildInsights(input: InsightInput, locale: Locale): Insight[] {
  const out: Insight[] = [];
  const add = (
    code: Insight["code"],
    severity: Insight["severity"],
    params: Record<string, string | number>,
    act?: InsightAction,
  ) => out.push({ code, severity, params, text: T[locale][code](params), ...(act ? { action: act } : {}) });

  if (!input.hasData) {
    add("start", "info", {}, action(null));
    return out;
  }

  for (const n of input.priorityAreas.slice(0, 2)) {
    add("focus_weak", "warning", { name: n.name, mastery: Math.round(n.assessment.mastery * 100) }, action(n));
  }
  const declining = input.declining[0];
  if (declining) add("declining", "warning", { name: declining.name }, action(declining));
  if (input.needsRevision.length > 0) {
    add("revise_due", "info", { count: input.needsRevision.length }, action(null));
  }
  const gap = input.difficultyGaps[0];
  if (gap) add("hard_questions", "info", { name: gap.name }, action(gap));

  const c = input.consistency;
  if (c.totalDays >= 7 && c.activeDays / c.totalDays < 0.3) {
    add("consistency_low", "info", { active: c.activeDays, total: c.totalDays });
  } else if (c.currentStreak >= 3) {
    add("streak", "positive", { streak: c.currentStreak });
  }
  return out;
}

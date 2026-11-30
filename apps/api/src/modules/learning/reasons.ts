export type ReasonCode =
  | "struggle_topic"
  | "low_mastery"
  | "overdue_revision"
  | "difficulty_up"
  | "difficulty_down"
  | "new_topic"
  | "new_area"
  | "retention"
  | "explore";

export type ReasonParams = { topic?: string; subcategory?: string; days?: number; mastery?: number };
export type ReasonSpec = { code: ReasonCode; params: ReasonParams };
export type Locale = "fr" | "en";

const plural = (n: number, locale: Locale, one: string, many: string) => (n === 1 ? one : many);

const TEXT: Record<Locale, Record<ReasonCode, (p: ReasonParams) => string>> = {
  en: {
    struggle_topic: (p) => `Recommended because you frequently struggle with ${p.topic ?? p.subcategory}.`,
    low_mastery: (p) => `Your ${p.subcategory} performance needs improvement.`,
    overdue_revision: (p) =>
      `You haven't practiced ${p.topic ?? p.subcategory} for ${p.days} ${plural(p.days ?? 0, "en", "day", "days")}.`,
    difficulty_up: (p) => `You are improving in ${p.subcategory}. Let's increase the difficulty.`,
    difficulty_down: (p) => `Let's reinforce the fundamentals of ${p.subcategory} first.`,
    new_topic: () => "You haven't explored this topic yet.",
    new_area: (p) => `Discover ${p.subcategory} to spot possible knowledge gaps.`,
    retention: (p) => `A refresher on ${p.subcategory} to keep what you know sharp.`,
    explore: () => "A varied question to complete your learning profile.",
  },
  fr: {
    struggle_topic: (p) => `Recommandé car vous avez souvent des difficultés avec ${p.topic ?? p.subcategory}.`,
    low_mastery: (p) => `Votre niveau en ${p.subcategory} doit progresser.`,
    overdue_revision: (p) =>
      `Vous n'avez pas pratiqué ${p.topic ?? p.subcategory} depuis ${p.days} ${plural(p.days ?? 0, "fr", "jour", "jours")}.`,
    difficulty_up: (p) => `Vous progressez en ${p.subcategory}. Augmentons la difficulté.`,
    difficulty_down: (p) => `Revoyons d'abord les bases de ${p.subcategory}.`,
    new_topic: () => "Vous n'avez pas encore exploré ce sujet.",
    new_area: (p) => `Découvrez ${p.subcategory} pour repérer d'éventuelles lacunes.`,
    retention: (p) => `Un rappel sur ${p.subcategory} pour consolider vos acquis.`,
    explore: () => "Une question variée pour compléter votre profil d'apprentissage.",
  },
};

/** Human sentence for a reason. Never contains anything about the answer. */
export function renderReason(spec: ReasonSpec, locale: Locale): string {
  return TEXT[locale][spec.code](spec.params);
}

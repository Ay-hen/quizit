export const MAX_SCORE = 20;

/** Extra seconds accepted after the time limit, to absorb network latency. */
export const TIME_GRACE_SECONDS = 5;

export type PerformanceLevel =
  | "excellent"
  | "very_good"
  | "good"
  | "needs_improvement"
  | "keep_practicing";

/**
 * Score out of 20, rounded to 2 decimals: (correct / total) x 20.
 * Unanswered questions count as wrong because they are part of the total.
 * Integer arithmetic on hundredths avoids floating point surprises.
 */
export function computeScore(correct: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((MAX_SCORE * 100 * correct) / total) / 100;
}

export function percentOf(correct: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((correct * 1000) / total) / 10;
}

/** 18-20 excellent, 16-17.99 very good, 14-15.99 good, 10-13.99 needs improvement, below 10 keep practicing. */
export function levelFor(score: number): PerformanceLevel {
  const hundredths = Math.round(score * 100);
  if (hundredths >= 1800) return "excellent";
  if (hundredths >= 1600) return "very_good";
  if (hundredths >= 1400) return "good";
  if (hundredths >= 1000) return "needs_improvement";
  return "keep_practicing";
}

export type AnswerFact = { questionId: string; selectedOptionId: string | null };

/**
 * Grades an attempt from the database truth (which option is correct), never from
 * a correctness flag stored on the answer or sent by the client.
 */
export function evaluateAttempt(input: {
  questionIds: string[];
  answers: AnswerFact[];
  correctOptionByQuestion: Map<string, string>;
}) {
  const inExam = new Set(input.questionIds);
  const perQuestion = new Map<string, boolean>();

  for (const answer of input.answers) {
    if (!answer.selectedOptionId || !inExam.has(answer.questionId)) continue;
    perQuestion.set(
      answer.questionId,
      input.correctOptionByQuestion.get(answer.questionId) === answer.selectedOptionId,
    );
  }

  const total = input.questionIds.length;
  let correct = 0;
  for (const isCorrect of perQuestion.values()) if (isCorrect) correct++;
  const incorrect = perQuestion.size - correct;

  return {
    total,
    correct,
    incorrect,
    unanswered: total - perQuestion.size,
    perQuestion,
    score: computeScore(correct, total),
  };
}

/**
 * Question ids whose stored answer differs from what the client believes was saved.
 * `expected` only lists answered questions, so a stored answer the client does not know
 * about (or a missing one it expects) is reported as well. Used to refuse a submission whose
 * persisted answers do not match what the student saw, instead of silently grading less.
 */
export function findAnswerMismatches(
  expected: Readonly<Record<string, string>>,
  persisted: readonly AnswerFact[],
): string[] {
  const stored = new Map<string, string>();
  for (const answer of persisted) {
    if (answer.selectedOptionId) stored.set(answer.questionId, answer.selectedOptionId);
  }
  const mismatched = new Set<string>();
  for (const [questionId, optionId] of Object.entries(expected)) {
    if (stored.get(questionId) !== optionId) mismatched.add(questionId);
  }
  for (const questionId of stored.keys()) {
    if (!(questionId in expected)) mismatched.add(questionId);
  }
  return [...mismatched].sort();
}

export function isExpired(
  attempt: { startedAt: Date; timeLimitSeconds: number | null },
  now: Date,
  graceSeconds = TIME_GRACE_SECONDS,
): boolean {
  if (!attempt.timeLimitSeconds) return false;
  return (
    now.getTime() > attempt.startedAt.getTime() + (attempt.timeLimitSeconds + graceSeconds) * 1000
  );
}

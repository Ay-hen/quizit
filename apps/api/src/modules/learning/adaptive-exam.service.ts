import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { createAttempt } from "../exams/exams.service.js";
import type { AdaptiveGenerateInput } from "./learning.schemas.js";
import {
  loadRecommendationInputs,
  planSession,
  reasonPayload,
  type RecommendationDb,
} from "./recommendations.service.js";

/**
 * POST /exams/generate?strategy=adaptive.
 * The engine picks the questions; the existing exam machinery creates the attempt, so
 * answering, both correction modes, grading, results and history all stay unchanged.
 */
export async function generateAdaptiveExam(userId: string, input: AdaptiveGenerateInput) {
  const inputs = await loadRecommendationInputs(
    prisma as unknown as RecommendationDb,
    userId,
    input,
  );
  const plan = planSession(inputs, { count: input.questionCount });
  if (plan.items.length === 0) {
    throw new AppError(422, "NO_QUESTIONS_AVAILABLE", "No questions match these settings");
  }

  const recommendations: Record<string, object> = {};
  for (const item of plan.items) {
    recommendations[item.candidate.id] = reasonPayload(item, input.locale);
  }

  const result = await createAttempt(userId, {
    where: { isActive: true },
    requested: input.questionCount,
    locale: input.locale,
    mode: input.mode,
    correctionMode:
      input.correctionMode ?? (input.mode === "EXAM" ? "AFTER_SUBMISSION" : "IMMEDIATE"),
    difficulty: null,
    randomOrder: input.randomOrder,
    timeLimitSeconds: input.timeLimitMinutes ? input.timeLimitMinutes * 60 : null,
    examId: null,
    filters: {
      strategy: "adaptive",
      category: input.category ?? null,
      subcategory: input.subcategory ?? null,
      mix: { requested: plan.requested, actual: plan.actual },
    },
    selection: {
      questionIds: plan.items.map((i) => i.candidate.id),
      recommendations,
    },
  });

  return {
    ...result,
    adaptive: { strategy: "adaptive", mix: { requested: plan.requested, actual: plan.actual } },
  };
}

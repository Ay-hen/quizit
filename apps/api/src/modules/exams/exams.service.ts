import { Prisma, type Difficulty } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { fromDbDifficulty, toDbDifficulty } from "../../lib/difficulty.js";
import { DEFAULT_TIMEZONE } from "../../lib/dates.js";
import { pickTranslation, type LocaleCode } from "../../lib/i18n.js";
import {
  evaluateAchievements,
  type NewAchievement,
} from "../achievements/achievements.service.js";
import { publicQuestionSelect, toPublicQuestion } from "../questions/public-question.js";
import {
  evaluateAttempt,
  findAnswerMismatches,
  isExpired,
  levelFor,
  percentOf,
} from "./exam-scoring.js";
import { buildRetryPlan } from "./retry-plan.js";
import { selectQuestionIds, shuffle } from "./question-selection.js";
import { recordGradedAnswers, type GradedAnswer } from "../learning/learning-profile.service.js";
import type { GenerateExamInput } from "./exams.schemas.js";

const localeIn = (locale: LocaleCode) => ({ in: [locale, "fr"] as LocaleCode[] });

// ------------------------------------------------------------------ helpers

async function loadOwnedAttempt(userId: string, attemptId: string) {
  // Filtering by userId means someone else's attempt looks exactly like a missing one.
  const attempt = await prisma.examAttempt.findFirst({ where: { id: attemptId, userId } });
  if (!attempt) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Exam not found");
  return attempt;
}

/**
 * Takes a shared lock on the attempt row and checks that it is still open.
 * Saves share the lock with each other; submitting (an UPDATE of the same row) waits for the
 * saves in flight, and saves that start after it wait, then see the closed attempt and fail.
 * So an answer is either stored before the exam is graded, or refused: never lost in between.
 */
async function lockOpenAttempt(tx: Prisma.TransactionClient, attemptId: string) {
  const open = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "ExamAttempt"
    WHERE "id" = ${attemptId}::uuid AND "status" = 'IN_PROGRESS'
    FOR SHARE`;
  if (open.length === 0) throw new AppError(409, "ATTEMPT_CLOSED", "This exam is already finished");
}

function orderOptions<T extends { id: string }>(options: T[], order: string[]): T[] {
  const byId = new Map(options.map((option) => [option.id, option]));
  const ordered = order.flatMap((id) => {
    const option = byId.get(id);
    return option ? [option] : [];
  });
  for (const option of options) if (!order.includes(option.id)) ordered.push(option);
  return ordered;
}

/**
 * Records one answered question for "unseen first" selection, the mistakes notebook
 * and smart revision. A wrong answer puts the question in the notebook, a later
 * correct answer takes it out.
 */
async function recordProgress(
  tx: Prisma.TransactionClient,
  userId: string,
  questionId: string,
  correct: boolean,
  at: Date,
) {
  await tx.userProgress.upsert({
    where: { userId_questionId: { userId, questionId } },
    create: {
      userId,
      questionId,
      timesSeen: 1,
      timesCorrect: correct ? 1 : 0,
      lastAnsweredAt: at,
      lastWasCorrect: correct,
      inMistakes: !correct,
    },
    update: {
      timesSeen: { increment: 1 },
      timesCorrect: { increment: correct ? 1 : 0 },
      lastAnsweredAt: at,
      lastWasCorrect: correct,
      inMistakes: !correct,
    },
  });
}

// ----------------------------------------------------------------- generate

export async function generateExam(userId: string, input: GenerateExamInput) {
  const template = input.examSlug
    ? await prisma.exam.findFirst({
        where: { slug: input.examSlug, isActive: true },
        include: { subcategories: { select: { id: true } } },
      })
    : null;
  if (input.examSlug && !template) {
    throw new AppError(404, "EXAM_NOT_FOUND", "Exam template not found");
  }

  const requested = input.questionCount ?? template?.questionCount;
  if (!requested) {
    throw new AppError(400, "VALIDATION_ERROR", "questionCount is required");
  }

  const difficulty = input.difficulty
    ? toDbDifficulty(input.difficulty)
    : (template?.difficulty ?? undefined);

  const where: Prisma.QuestionWhereInput = { isActive: true };
  if (difficulty) where.difficulty = difficulty;
  if (template) {
    where.subcategory =
      template.subcategories.length > 0
        ? { id: { in: template.subcategories.map((sub) => sub.id) } }
        : { categoryId: template.categoryId };
  } else if (input.category) {
    where.subcategory = {
      category: { slug: input.category },
      ...(input.subcategory ? { slug: input.subcategory } : {}),
    };
  }

  return createAttempt(userId, {
    where,
    requested,
    locale: input.locale,
    mode: input.mode,
    correctionMode:
      input.correctionMode ?? (input.mode === "EXAM" ? "AFTER_SUBMISSION" : "IMMEDIATE"),
    difficulty: difficulty ?? null,
    randomOrder: input.randomOrder,
    timeLimitSeconds: input.timeLimitMinutes ? input.timeLimitMinutes * 60 : null,
    examId: template?.id ?? null,
    filters: {
      examSlug: input.examSlug ?? null,
      category: input.category ?? null,
      subcategory: input.subcategory ?? null,
      difficulty: input.difficulty ?? null,
    },
  });
}

export type CreateAttemptParams = {
  /** Which questions are eligible. */
  where: Prisma.QuestionWhereInput;
  requested: number;
  locale: LocaleCode;
  mode: "PRACTICE" | "EXAM";
  correctionMode: "IMMEDIATE" | "AFTER_SUBMISSION";
  difficulty: Difficulty | null;
  randomOrder: boolean;
  timeLimitSeconds: number | null;
  examId: string | null;
  filters: Prisma.InputJsonObject;
  emptyMessage?: string;
  /**
   * Questions already chosen by the caller (adaptive sessions). Skips the default
   * selection, keeps the given order, and stores why each one was picked.
   */
  selection?: { questionIds: string[]; recommendations?: Record<string, object> };
};

/**
 * Draws the questions (never answered ones first, then the least recently answered),
 * snapshots them with their option order and returns the running attempt.
 * Shared by exam generation and by the mistakes notebook retry.
 */
export async function createAttempt(userId: string, params: CreateAttemptParams) {
  const { where, requested } = params;

  let selectedIds: string[];
  if (params.selection) {
    selectedIds = params.selection.questionIds;
    if (selectedIds.length === 0) {
      throw new AppError(422, "NO_QUESTIONS_AVAILABLE", params.emptyMessage ?? "No questions match these settings");
    }
  } else {
    const [candidates, seenRows] = await Promise.all([
      prisma.question.findMany({ where, select: { id: true } }),
      prisma.userProgress.findMany({
        where: { userId, timesSeen: { gt: 0 }, question: where },
        select: { questionId: true, lastAnsweredAt: true },
      }),
    ]);

    if (candidates.length === 0) {
      throw new AppError(
        422,
        "NO_QUESTIONS_AVAILABLE",
        params.emptyMessage ?? "No questions match these settings",
      );
    }

    const seenIds = new Set(seenRows.map((row) => row.questionId));
    selectedIds = selectQuestionIds({
      unseenIds: candidates.map((c) => c.id).filter((id) => !seenIds.has(id)),
      seen: seenRows.map((row) => ({ id: row.questionId, lastAnsweredAt: row.lastAnsweredAt })),
      count: Math.min(requested, candidates.length),
    });
  }

  const selected = await prisma.question.findMany({
    where: { id: { in: selectedIds } },
    select: {
      id: true,
      code: true,
      options: { select: { id: true }, orderBy: { position: "asc" } },
    },
  });

  // Random: shuffled questions and options. Sequential: by code, options in their original order.
  // A caller-chosen selection keeps its order (it is ranked on purpose).
  const ordered = params.selection
    ? params.selection.questionIds.flatMap((id) => selected.filter((q) => q.id === id))
    : params.randomOrder
      ? shuffle(selected)
      : [...selected].sort((a, b) => a.code.localeCompare(b.code));

  const attempt = await prisma.examAttempt.create({
    data: {
      userId,
      examId: params.examId,
      locale: params.locale,
      mode: params.mode,
      correctionMode: params.correctionMode,
      difficulty: params.difficulty,
      randomOrder: params.randomOrder,
      timeLimitSeconds: params.timeLimitSeconds,
      requestedQuestions: requested,
      filters: params.filters,
      questions: {
        create: ordered.map((question, position) => {
          const optionIds = question.options.map((option) => option.id);
          return {
            questionId: question.id,
            position,
            optionOrder: params.randomOrder ? shuffle(optionIds) : optionIds,
            ...(params.selection?.recommendations?.[question.id]
              ? { recommendation: params.selection.recommendations[question.id] as Prisma.InputJsonObject }
              : {}),
          };
        }),
      },
    },
    select: { id: true },
  });

  const view = await getAttemptView(userId, attempt.id);
  const warnings =
    ordered.length < requested
      ? [{ code: "FEWER_QUESTIONS_AVAILABLE", requested, available: ordered.length }]
      : [];

  return { ...view, warnings };
}

// ------------------------------------------------------- in-progress view

/**
 * What the client sees while an exam is running. It never contains correct answers
 * or explanations, except for questions already answered in IMMEDIATE mode, where
 * the answer was revealed at the time.
 */
export async function getAttemptView(userId: string, attemptId: string) {
  const attempt = await loadOwnedAttempt(userId, attemptId);
  if (attempt.status !== "IN_PROGRESS") {
    throw new AppError(409, "ATTEMPT_CLOSED", "This exam is already finished", {
      status: attempt.status,
    });
  }
  const locale = attempt.locale as LocaleCode;

  const [rows, answers] = await Promise.all([
    prisma.examAttemptQuestion.findMany({
      where: { attemptId },
      orderBy: { position: "asc" },
      select: {
        questionId: true,
        position: true,
        optionOrder: true,
        recommendation: true,
        question: { select: publicQuestionSelect(locale) },
      },
    }),
    prisma.userAnswer.findMany({
      where: { attemptId },
      select: { questionId: true, selectedOptionId: true, isCorrect: true },
    }),
  ]);

  const answerByQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));

  const reveals = new Map<string, { correctOptionId: string | null; explanation: string }>();
  if (attempt.correctionMode === "IMMEDIATE" && answers.length > 0) {
    const answered = await prisma.question.findMany({
      where: { id: { in: answers.map((answer) => answer.questionId) } },
      select: {
        id: true,
        options: { where: { isCorrect: true }, select: { id: true } },
        translations: { where: { locale: localeIn(locale) }, select: { locale: true, explanation: true } },
      },
    });
    for (const question of answered) {
      reveals.set(question.id, {
        correctOptionId: question.options[0]?.id ?? null,
        explanation: pickTranslation(question.translations, locale)?.explanation ?? "",
      });
    }
  }

  const deadline = attempt.timeLimitSeconds
    ? new Date(attempt.startedAt.getTime() + attempt.timeLimitSeconds * 1000)
    : null;

  return {
    attempt: {
      id: attempt.id,
      status: attempt.status,
      mode: attempt.mode,
      correctionMode: attempt.correctionMode,
      locale: attempt.locale,
      difficulty: attempt.difficulty ? fromDbDifficulty(attempt.difficulty) : null,
      randomOrder: attempt.randomOrder,
      timeLimitSeconds: attempt.timeLimitSeconds,
      startedAt: attempt.startedAt,
      deadline,
      requestedQuestions: attempt.requestedQuestions,
      totalQuestions: rows.length,
      answeredCount: answers.length,
    },
    questions: rows.map((row) => {
      const question = toPublicQuestion(row.question, locale);
      const answer = answerByQuestion.get(row.questionId);
      const reveal = reveals.get(row.questionId);
      return {
        number: row.position + 1,
        id: question.id,
        code: question.code,
        difficulty: question.difficulty,
        tags: question.tags,
        category: question.category,
        subcategory: question.subcategory,
        text: question.text,
        options: orderOptions(question.options, row.optionOrder).map((option) => ({
          id: option.id,
          text: option.text,
        })),
        selectedOptionId: answer?.selectedOptionId ?? null,
        // Adaptive sessions: why this question was picked (never contains answers).
        ...(row.recommendation ? { recommendation: row.recommendation } : {}),
        ...(answer && reveal
          ? {
              reveal: {
                correct: answer.isCorrect === true,
                correctOptionId: reveal.correctOptionId,
                explanation: reveal.explanation,
              },
            }
          : {}),
      };
    }),
  };
}

// ------------------------------------------------------------------ answers

export async function saveAnswer(
  userId: string,
  attemptId: string,
  questionId: string,
  optionId: string | null,
  timeSpentSeconds?: number | null,
) {
  const attempt = await loadOwnedAttempt(userId, attemptId);
  if (attempt.status !== "IN_PROGRESS") {
    throw new AppError(409, "ATTEMPT_CLOSED", "This exam is already finished");
  }
  if (isExpired(attempt, new Date())) {
    throw new AppError(409, "TIME_EXPIRED", "The time limit has passed, submit the exam");
  }
  const locale = attempt.locale as LocaleCode;

  const examQuestion = await prisma.examAttemptQuestion.findUnique({
    where: { attemptId_questionId: { attemptId, questionId } },
    select: {
      optionOrder: true,
      question: {
        select: {
          options: { select: { id: true, isCorrect: true } },
          translations: {
            where: { locale: localeIn(locale) },
            select: { locale: true, explanation: true },
          },
        },
      },
    },
  });
  if (!examQuestion) {
    throw new AppError(404, "QUESTION_NOT_IN_EXAM", "This question is not part of the exam");
  }
  // optionOrder holds exactly the options of this question, so this also
  // rejects options belonging to other questions.
  if (optionId !== null && !examQuestion.optionOrder.includes(optionId)) {
    throw new AppError(400, "INVALID_OPTION", "This option does not belong to the question");
  }

  // ---- correction after submission: answers can change, nothing is revealed
  if (attempt.correctionMode === "AFTER_SUBMISSION") {
    await prisma.$transaction(async (tx) => {
      await lockOpenAttempt(tx, attemptId);
      if (optionId === null) {
        await tx.userAnswer.deleteMany({ where: { attemptId, questionId } });
        return;
      }
      await tx.userAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId } },
        create: { attemptId, userId, questionId, selectedOptionId: optionId },
        update: { selectedOptionId: optionId, answeredAt: new Date() },
      });
    });
    return { saved: true as const, selectedOptionId: optionId };
  }

  // ---- immediate correction: one answer per question, locked once given
  if (optionId === null) {
    throw new AppError(400, "ANSWER_REQUIRED", "Choose an option");
  }
  const correctOptionId = examQuestion.question.options.find((option) => option.isCorrect)?.id;
  if (!correctOptionId) {
    throw new AppError(500, "QUESTION_MISCONFIGURED", "This question has no correct option");
  }
  const correct = optionId === correctOptionId;
  // Response time is only kept when plausible (1 s to 10 min): a tab left open is noise.
  const seconds =
    timeSpentSeconds != null && timeSpentSeconds >= 1 && timeSpentSeconds <= 600
      ? Math.round(timeSpentSeconds)
      : null;

  try {
    await prisma.$transaction(async (tx) => {
      await lockOpenAttempt(tx, attemptId);
      const at = new Date();
      await tx.userAnswer.create({
        data: {
          attemptId,
          userId,
          questionId,
          selectedOptionId: optionId,
          isCorrect: correct,
          timeSpentSeconds: seconds,
        },
      });
      await recordProgress(tx, userId, questionId, correct, at);
      // Same transaction as the graded answer: counted once, or not at all.
      await recordGradedAnswers(tx, userId, [
        { questionId, correct, at, responseSeconds: seconds },
      ]);
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError(409, "ANSWER_LOCKED", "This question was already answered");
    }
    throw err;
  }

  return {
    saved: true as const,
    selectedOptionId: optionId,
    correct,
    correctOptionId,
    explanation: pickTranslation(examQuestion.question.translations, locale)?.explanation ?? "",
  };
}

// ------------------------------------------------------------------- submit

export async function submitExam(
  userId: string,
  attemptId: string,
  options: { timezone?: string; expectedAnswers?: Record<string, string> } = {},
) {
  const attempt = await prisma.examAttempt.findFirst({
    where: { id: attemptId, userId },
    include: { questions: { select: { questionId: true } } },
  });
  if (!attempt) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Exam not found");

  // Submitting twice (double click, retry after a network error) just returns the results.
  if (attempt.status === "SUBMITTED") {
    return { ...(await getResults(userId, attemptId)), newAchievements: [] as NewAchievement[] };
  }
  if (attempt.status !== "IN_PROGRESS") {
    throw new AppError(409, "ATTEMPT_CLOSED", "This exam can no longer be submitted");
  }

  const questionIds = attempt.questions.map((q) => q.questionId);
  // Which option is correct never changes while the exam runs, so this can be read up front.
  const correctOptions = await prisma.answerOption.findMany({
    where: { isCorrect: true, questionId: { in: questionIds } },
    select: { id: true, questionId: true },
  });
  const correctOptionByQuestion = new Map(correctOptions.map((o) => [o.questionId, o.id]));

  const now = new Date();
  const elapsed = Math.floor((now.getTime() - attempt.startedAt.getTime()) / 1000);
  const durationSeconds = attempt.timeLimitSeconds
    ? Math.min(elapsed, attempt.timeLimitSeconds)
    : elapsed;
  // After the deadline the student cannot fix anything any more: grade what is stored.
  const pastDeadline =
    attempt.timeLimitSeconds != null &&
    now.getTime() > attempt.startedAt.getTime() + attempt.timeLimitSeconds * 1000;

  let closedByThisRequest = false;
  await prisma.$transaction(
    async (tx) => {
      // Only one request can move the attempt out of IN_PROGRESS. The UPDATE also waits for the
      // answers being saved right now (see lockOpenAttempt) and blocks the ones that come later.
      const claimed = await tx.examAttempt.updateMany({
        where: { id: attemptId, status: "IN_PROGRESS" },
        data: { status: "SUBMITTED", submittedAt: now, durationSeconds },
      });
      if (claimed.count === 0) return;
      closedByThisRequest = true;

      // The answers are read here, after the attempt is closed: this is exactly what gets graded.
      const answers = await tx.userAnswer.findMany({
        where: { attemptId },
        select: { id: true, questionId: true, selectedOptionId: true, isCorrect: true },
      });

      if (options.expectedAnswers && !pastDeadline) {
        const mismatched = findAnswerMismatches(options.expectedAnswers, answers);
        if (mismatched.length > 0) {
          // Throwing rolls the claim back: the exam stays open and nothing is graded.
          throw new AppError(
            409,
            "ANSWERS_OUT_OF_SYNC",
            "Some answers are not saved on the server. Nothing was submitted.",
            { questionIds: mismatched },
          );
        }
      }

      const evaluation = evaluateAttempt({ questionIds, answers, correctOptionByQuestion });
      await tx.examAttempt.update({
        where: { id: attemptId },
        data: {
          scoreOutOf20: evaluation.score,
          correctCount: evaluation.correct,
          incorrectCount: evaluation.incorrect,
          unansweredCount: evaluation.unanswered,
        },
      });

      const graded: GradedAnswer[] = [];
      for (const answer of answers) {
        const isCorrect = evaluation.perQuestion.get(answer.questionId);
        if (isCorrect === undefined) continue;
        if (answer.isCorrect !== isCorrect) {
          await tx.userAnswer.update({ where: { id: answer.id }, data: { isCorrect } });
        }
        // In IMMEDIATE mode progress was recorded answer by answer; recording it
        // again here would double count.
        if (attempt.correctionMode === "AFTER_SUBMISSION") {
          await recordProgress(tx, userId, answer.questionId, isCorrect, now);
          graded.push({ questionId: answer.questionId, correct: isCorrect, at: now });
        }
      }
      // Learning profile: only graded answers, once, in the transaction that closed the attempt.
      await recordGradedAnswers(tx, userId, graded);
    },
    { timeout: 30_000 },
  );

  const results = await getResults(userId, attemptId);

  // Achievements are a bonus: a failure here must never break the submission.
  let newAchievements: NewAchievement[] = [];
  if (closedByThisRequest) {
    try {
      newAchievements = await evaluateAchievements(userId, {
        timezone: options.timezone ?? DEFAULT_TIMEZONE,
        locale: attempt.locale as LocaleCode,
      });
    } catch (err) {
      console.error("Achievement evaluation failed", err);
    }
  }

  return { ...results, newAchievements };
}

// ------------------------------------------------------------------ results

/** The only place where correct answers and explanations are returned, and only once the exam is submitted. */
export async function getResults(userId: string, attemptId: string) {
  const attempt = await loadOwnedAttempt(userId, attemptId);
  if (attempt.status !== "SUBMITTED") {
    throw new AppError(409, "ATTEMPT_NOT_SUBMITTED", "Results are available after submission", {
      status: attempt.status,
    });
  }
  const locale = attempt.locale as LocaleCode;
  const translations = { where: { locale: localeIn(locale) } };

  const [rows, answers] = await Promise.all([
    prisma.examAttemptQuestion.findMany({
      where: { attemptId },
      orderBy: { position: "asc" },
      select: {
        questionId: true,
        optionOrder: true,
        question: {
          select: {
            code: true,
            difficulty: true,
            translations: { ...translations, select: { locale: true, text: true, explanation: true } },
            options: {
              select: {
                id: true,
                isCorrect: true,
                translations: { ...translations, select: { locale: true, text: true } },
              },
            },
            subcategory: {
              select: {
                slug: true,
                translations: { ...translations, select: { locale: true, name: true } },
                category: {
                  select: {
                    slug: true,
                    translations: { ...translations, select: { locale: true, name: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.userAnswer.findMany({
      where: { attemptId },
      select: { questionId: true, selectedOptionId: true, isCorrect: true },
    }),
  ]);

  const answerByQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
  const byCategory = new Map<string, { slug: string; name: string; correct: number; total: number }>();

  const questions = rows.map((row, index) => {
    const q = row.question;
    const answer = answerByQuestion.get(row.questionId);
    const selectedOptionId = answer?.selectedOptionId ?? null;
    const isCorrect = selectedOptionId ? answer?.isCorrect === true : null;

    const category = q.subcategory.category;
    const categoryName = pickTranslation(category.translations, locale)?.name ?? category.slug;
    const stats = byCategory.get(category.slug) ?? {
      slug: category.slug,
      name: categoryName,
      correct: 0,
      total: 0,
    };
    stats.total += 1;
    if (isCorrect) stats.correct += 1;
    byCategory.set(category.slug, stats);

    const options = orderOptions(
      q.options.map((option) => ({
        id: option.id,
        isCorrect: option.isCorrect,
        text: pickTranslation(option.translations, locale)?.text ?? "",
      })),
      row.optionOrder,
    );

    return {
      number: index + 1,
      id: row.questionId,
      code: q.code,
      difficulty: fromDbDifficulty(q.difficulty),
      category: { slug: category.slug, name: categoryName },
      subcategory: {
        slug: q.subcategory.slug,
        name: pickTranslation(q.subcategory.translations, locale)?.name ?? q.subcategory.slug,
      },
      text: pickTranslation(q.translations, locale)?.text ?? "",
      options,
      selectedOptionId,
      correctOptionId: options.find((option) => option.isCorrect)?.id ?? null,
      isCorrect,
      explanation: pickTranslation(q.translations, locale)?.explanation ?? "",
    };
  });

  const correct = attempt.correctCount ?? 0;
  const incorrect = attempt.incorrectCount ?? 0;
  const unanswered = attempt.unansweredCount ?? 0;
  const total = correct + incorrect + unanswered;
  const score = Number(attempt.scoreOutOf20 ?? 0);

  return {
    attempt: {
      id: attempt.id,
      mode: attempt.mode,
      correctionMode: attempt.correctionMode,
      locale: attempt.locale,
      difficulty: attempt.difficulty ? fromDbDifficulty(attempt.difficulty) : null,
      startedAt: attempt.startedAt,
      submittedAt: attempt.submittedAt,
      durationSeconds: attempt.durationSeconds,
      timeLimitSeconds: attempt.timeLimitSeconds,
      requestedQuestions: attempt.requestedQuestions,
      // Lets the results page offer "retry" with a brand new draw and shuffle.
      retry: buildRetryPlan(attempt),
    },
    score: {
      outOf20: score,
      correct,
      incorrect,
      unanswered,
      total,
      percent: percentOf(correct, total),
      level: levelFor(score),
    },
    byCategory: [...byCategory.values()].map((stats) => ({
      ...stats,
      percent: percentOf(stats.correct, stats.total),
    })),
    questions,
  };
}

// ------------------------------------------------------------------ history

export async function listHistory(
  userId: string,
  query: { status: "SUBMITTED" | "IN_PROGRESS"; locale: LocaleCode; page: number; pageSize: number },
) {
  const where = { userId, status: query.status };

  const [rows, total] = await Promise.all([
    prisma.examAttempt.findMany({
      where,
      orderBy: { startedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        status: true,
        mode: true,
        correctionMode: true,
        difficulty: true,
        locale: true,
        startedAt: true,
        submittedAt: true,
        durationSeconds: true,
        scoreOutOf20: true,
        correctCount: true,
        incorrectCount: true,
        unansweredCount: true,
        _count: { select: { questions: true } },
        exam: {
          select: {
            slug: true,
            translations: { where: { locale: localeIn(query.locale) }, select: { locale: true, title: true } },
          },
        },
      },
    }),
    prisma.examAttempt.count({ where }),
  ]);

  return {
    items: rows.map((row) => {
      const score = Number(row.scoreOutOf20 ?? 0);
      const correct = row.correctCount ?? 0;
      return {
        id: row.id,
        status: row.status,
        mode: row.mode,
        correctionMode: row.correctionMode,
        difficulty: row.difficulty ? fromDbDifficulty(row.difficulty) : null,
        locale: row.locale,
        startedAt: row.startedAt,
        submittedAt: row.submittedAt,
        durationSeconds: row.durationSeconds,
        totalQuestions: row._count.questions,
        examSlug: row.exam?.slug ?? null,
        title: row.exam ? (pickTranslation(row.exam.translations, query.locale)?.title ?? null) : null,
        score:
          row.status === "SUBMITTED"
            ? {
                outOf20: score,
                correct,
                incorrect: row.incorrectCount ?? 0,
                unanswered: row.unansweredCount ?? 0,
                percent: percentOf(correct, row._count.questions),
                level: levelFor(score),
              }
            : null,
      };
    }),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

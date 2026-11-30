import { z } from "zod";
import { difficultyQuerySchemaValues } from "../../lib/difficulty.js";
import { timezoneSchema } from "../../lib/dates.js";
import { localeSchema } from "../../lib/i18n.js";

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const generateExamSchema = z
  .object({
    // Either use an exam template, or pick filters yourself (none = whole bank, e.g. daily challenge).
    examSlug: slug.optional(),
    category: slug.optional(),
    subcategory: slug.optional(),
    difficulty: z.enum(difficultyQuerySchemaValues).optional(),
    questionCount: z.number().int().min(1).max(200).optional(),
    locale: localeSchema.default("fr"),
    mode: z.enum(["PRACTICE", "EXAM"]).default("PRACTICE"),
    // Default: PRACTICE corrects immediately, EXAM corrects after submission.
    correctionMode: z.enum(["IMMEDIATE", "AFTER_SUBMISSION"]).optional(),
    randomOrder: z.boolean().default(true),
    timeLimitMinutes: z.number().int().min(1).max(300).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.examSlug && (value.category || value.subcategory)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["examSlug"],
        message: "Use either examSlug or category/subcategory, not both",
      });
    }
    if (value.subcategory && !value.category) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["category"],
        message: "category is required when subcategory is set",
      });
    }
    if (!value.examSlug && value.questionCount === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["questionCount"],
        message: "questionCount is required unless examSlug is given",
      });
    }
  });

export type GenerateExamInput = z.infer<typeof generateExamSchema>;

export const answerBodySchema = z
  .object({
    optionId: z.string().uuid().nullable(),
    // Optional: seconds spent on the question. Only used in immediate correction mode.
    timeSpentSeconds: z.number().min(0).max(3600).optional(),
  })
  .strict();

export const submitBodySchema = z
  .object({
    // Used for the study-streak achievement; defaults to Morocco time.
    timezone: timezoneSchema.optional(),
    // Integrity check, never used for scoring: the answers (questionId -> optionId) the client
    // believes are saved. If they differ from what the database holds, the exam is not graded
    // (409 ANSWERS_OUT_OF_SYNC) so no answer is silently lost. Ignored once the time limit has passed.
    expectedAnswers: z.record(z.string().uuid(), z.string().uuid()).optional(),
  })
  .strict();

export const historyQuerySchema = z.object({
  status: z.enum(["SUBMITTED", "IN_PROGRESS"]).default("SUBMITTED"),
  locale: localeSchema.default("fr"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const uuidParam = z.string().uuid();

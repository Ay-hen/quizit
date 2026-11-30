import { z } from "zod";

/**
 * Schemas for the content pipeline (taxonomy + question bank).
 * Used by the validation script, the seed script and, later, the admin JSON import.
 */

export const LOCALES = ["fr", "en"] as const;
export type LocaleCode = (typeof LOCALES)[number];

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;

const slugSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be a lowercase slug (a-z, 0-9, hyphens)");

const subcategoryKeySchema = z
  .string()
  .regex(/^[a-z0-9-]+\/[a-z0-9-]+$/, 'must look like "category-slug/subcategory-slug"');

function bilingual(min: number, max: number) {
  return z.object({
    fr: z.string().trim().min(min).max(max),
    en: z.string().trim().min(min).max(max),
  });
}

// ---------------------------------------------------------------- questions

export const questionImportSchema = z
  .object({
    code: z
      .string()
      .regex(/^[A-Z][A-Z0-9]*-\d{3,4}$/, 'must look like "JAVA-001"'),
    difficulty: z.enum(DIFFICULTIES),
    tags: z
      .array(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "tags are lowercase a-z, 0-9, single hyphens between segments"))
      .max(10)
      .default([]),
    source: z
      .object({
        type: z.enum(["original", "past_exam"]).default("original"),
        reference: z.string().trim().min(3).max(300).optional(),
        year: z.number().int().min(1990).max(2100).optional(),
      })
      .default({ type: "original" }),
    text: bilingual(10, 600),
    options: z
      .array(
        z.object({
          fr: z.string().trim().min(1).max(300),
          en: z.string().trim().min(1).max(300),
        }),
      )
      .min(2)
      .max(6),
    correct: z.number().int().min(0),
    explanation: bilingual(20, 2000),
  })
  .superRefine((q, ctx) => {
    if (q.correct >= q.options.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["correct"],
        message: `index ${q.correct} is out of range for ${q.options.length} options`,
      });
    }

    for (const locale of LOCALES) {
      const seen = new Set<string>();
      q.options.forEach((option, index) => {
        const key = option[locale].toLowerCase().replace(/\s+/g, " ");
        if (seen.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["options", index, locale],
            message: `duplicate option text in "${locale}"`,
          });
        }
        seen.add(key);
      });
    }

    if (q.source.type === "past_exam") {
      if (!q.source.reference) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["source", "reference"],
          message: "past_exam questions require a verifiable reference",
        });
      }
      if (!q.source.year) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["source", "year"],
          message: "past_exam questions require the exam year",
        });
      }
    } else if (q.source.year !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["source", "year"],
        message: 'an exam year is only allowed when source.type is "past_exam"',
      });
    }
  });

export type QuestionImport = z.infer<typeof questionImportSchema>;

export const questionFileSchema = z.object({
  category: slugSchema,
  subcategory: slugSchema,
  questions: z.array(questionImportSchema).min(1),
});

export type QuestionFile = z.infer<typeof questionFileSchema>;

// ----------------------------------------------------------------- taxonomy

export const ACHIEVEMENT_METRICS = [
  "EXAMS_COMPLETED",
  "QUESTIONS_ANSWERED",
  "CORRECT_STREAK",
  "STUDY_STREAK_DAYS",
] as const;

export const taxonomySchema = z.object({
  categories: z
    .array(
      z.object({
        slug: slugSchema,
        icon: z.string().min(1),
        name: bilingual(2, 120),
        description: bilingual(10, 300),
        subcategories: z
          .array(z.object({ slug: slugSchema, name: bilingual(2, 120) }))
          .min(1),
      }),
    )
    .min(1),
  exams: z
    .array(
      z.object({
        slug: slugSchema,
        category: slugSchema,
        subcategories: z.array(subcategoryKeySchema).default([]),
        questionCount: z.number().int().min(5).max(200),
        difficulty: z.enum(DIFFICULTIES).optional(),
        title: bilingual(3, 150),
      }),
    )
    .default([]),
  achievements: z
    .array(
      z.object({
        code: slugSchema,
        icon: z.string().min(1),
        metric: z.enum(ACHIEVEMENT_METRICS),
        threshold: z.number().int().positive(),
        name: bilingual(2, 120),
        description: bilingual(5, 300),
      }),
    )
    .default([]),
});

export type Taxonomy = z.infer<typeof taxonomySchema>;

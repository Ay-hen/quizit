import { z } from "zod";
import { localeSchema } from "../../lib/i18n.js";
import { DEFAULT_TIMEZONE, timezoneSchema } from "../../lib/dates.js";

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** Body of POST /exams/generate?strategy=adaptive. Sizes 10 / 25 / 50 / 100 or any custom 1-200. */
export const adaptiveGenerateSchema = z
  .object({
    questionCount: z.number().int().min(1).max(200).default(25),
    locale: localeSchema.default("fr"),
    mode: z.enum(["PRACTICE", "EXAM"]).default("PRACTICE"),
    correctionMode: z.enum(["IMMEDIATE", "AFTER_SUBMISSION"]).optional(),
    // Options are shuffled; the order of the questions is the engine's, always.
    randomOrder: z.boolean().default(true),
    timeLimitMinutes: z.number().int().min(1).max(300).optional(),
    // Optional focus on one subject.
    category: slug.optional(),
    subcategory: slug.optional(),
  })
  .strict()
  .refine((v) => !v.subcategory || Boolean(v.category), {
    path: ["category"],
    message: "category is required when subcategory is set",
  });

export type AdaptiveGenerateInput = z.infer<typeof adaptiveGenerateSchema>;

export const generateStrategySchema = z.enum(["standard", "adaptive"]).default("standard");

const uuid = z.string().uuid();

export const recommendationsQuerySchema = z
  .object({
    count: z.coerce.number().int().min(1).max(50).default(10),
    locale: localeSchema.default("fr"),
    category: slug.optional(),
    subcategory: slug.optional(),
    // Questions the client already shows, comma separated (infinite feed).
    excludeIds: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []))
      .pipe(z.array(uuid).max(500)),
  })
  .refine((v) => !v.subcategory || Boolean(v.category), {
    path: ["category"],
    message: "category is required when subcategory is set",
  });

export const masteryQuerySchema = z.object({
  locale: localeSchema.default("fr"),
  level: z.enum(["category", "subcategory", "topic"]).optional(),
  category: slug.optional(),
});

export const learningProfileQuerySchema = z.object({
  locale: localeSchema.default("fr"),
});

export const learningAnalyticsQuerySchema = z.object({
  days: z.coerce
    .number()
    .refine((v) => [7, 30, 90].includes(v), "days must be 7, 30 or 90")
    .default(30),
  locale: localeSchema.default("fr"),
  timezone: timezoneSchema.default(DEFAULT_TIMEZONE),
});

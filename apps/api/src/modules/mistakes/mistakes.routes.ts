import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../lib/async-handler.js";
import { difficultyQuerySchemaValues } from "../../lib/difficulty.js";
import { localeSchema } from "../../lib/i18n.js";
import { paginationQuery } from "../../lib/pagination.js";
import { subcategoryNeedsCategory } from "../../lib/question-filters.js";
import { requireAuth } from "../../middleware/auth.js";
import { listMistakes, retryMistakes } from "./mistakes.service.js";

export const mistakesRouter = Router();

mistakesRouter.use(requireAuth);

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const categoryRule = {
  message: subcategoryNeedsCategory.message,
  path: ["category"],
};

const listQuery = z
  .object({
    locale: localeSchema.default("fr"),
    category: slug.optional(),
    subcategory: slug.optional(),
    difficulty: z.enum(difficultyQuerySchemaValues).optional(),
    reveal: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
    ...paginationQuery,
  })
  .refine(subcategoryNeedsCategory.check, categoryRule);

const retryBody = z
  .object({
    questionCount: z.number().int().min(1).max(100).default(10),
    locale: localeSchema.default("fr"),
    category: slug.optional(),
    subcategory: slug.optional(),
    difficulty: z.enum(difficultyQuerySchemaValues).optional(),
    correctionMode: z.enum(["IMMEDIATE", "AFTER_SUBMISSION"]).default("IMMEDIATE"),
    randomOrder: z.boolean().default(true),
    timeLimitMinutes: z.number().int().min(1).max(300).optional(),
  })
  .strict()
  .refine(subcategoryNeedsCategory.check, categoryRule);

mistakesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await listMistakes(req.user!.id, listQuery.parse(req.query)));
  }),
);

mistakesRouter.post(
  "/retry",
  asyncHandler(async (req, res) => {
    res.status(201).json(await retryMistakes(req.user!.id, retryBody.parse(req.body ?? {})));
  }),
);

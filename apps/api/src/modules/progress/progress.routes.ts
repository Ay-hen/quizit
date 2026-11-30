import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../lib/async-handler.js";
import { DEFAULT_TIMEZONE, timezoneSchema } from "../../lib/dates.js";
import { localeSchema } from "../../lib/i18n.js";
import { requireAuth } from "../../middleware/auth.js";
import { getOverview, getRevision, getStatistics, getWeakTopics } from "./progress.service.js";
import {
  getAdaptiveRevisionInfo,
  getLearningAnalytics,
  getLearningProfile,
  getMasteryView,
} from "../learning/analytics.service.js";
import { recommend } from "../learning/recommendations.service.js";
import {
  learningAnalyticsQuerySchema,
  learningProfileQuerySchema,
  masteryQuerySchema,
  recommendationsQuerySchema,
} from "../learning/learning.schemas.js";

export const progressRouter = Router();

progressRouter.use(requireAuth);

const base = z.object({
  locale: localeSchema.default("fr"),
  timezone: timezoneSchema.default(DEFAULT_TIMEZONE),
});

const statisticsQuery = base.extend({
  days: z.coerce
    .number()
    .refine((value) => [7, 30, 90].includes(value), "days must be 7, 30 or 90")
    .default(30),
});

const weakTopicsQuery = z.object({
  locale: localeSchema.default("fr"),
  minAnswers: z.coerce.number().int().min(1).max(50).default(3),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

progressRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await getOverview(req.user!.id, base.parse(req.query)));
  }),
);

progressRouter.get(
  "/statistics",
  asyncHandler(async (req, res) => {
    res.json(await getStatistics(req.user!.id, statisticsQuery.parse(req.query)));
  }),
);

progressRouter.get(
  "/weak-topics",
  asyncHandler(async (req, res) => {
    const query = weakTopicsQuery.parse(req.query);
    // Existing fields are unchanged; `mastery` adds the mastery-based weakness report.
    const [legacy, profile] = await Promise.all([
      getWeakTopics(req.user!.id, query),
      getLearningProfile(req.user!.id, { locale: query.locale }),
    ]);
    res.json({ ...legacy, mastery: profile.weaknessReport });
  }),
);

progressRouter.get(
  "/revision",
  asyncHandler(async (req, res) => {
    const { locale } = z.object({ locale: localeSchema.default("fr") }).parse(req.query);
    const [legacy, adaptive] = await Promise.all([
      getRevision(req.user!.id, { locale }),
      getAdaptiveRevisionInfo(req.user!.id, { locale }),
    ]);
    res.json({ ...legacy, ...adaptive });
  }),
);

// ---- adaptive learning (see docs/learning-engine.md)

progressRouter.get(
  "/mastery",
  asyncHandler(async (req, res) => {
    res.json(await getMasteryView(req.user!.id, masteryQuerySchema.parse(req.query)));
  }),
);

progressRouter.get(
  "/learning-profile",
  asyncHandler(async (req, res) => {
    res.json(await getLearningProfile(req.user!.id, learningProfileQuerySchema.parse(req.query)));
  }),
);

progressRouter.get(
  "/learning-analytics",
  asyncHandler(async (req, res) => {
    res.json(await getLearningAnalytics(req.user!.id, learningAnalyticsQuerySchema.parse(req.query)));
  }),
);

// Smart Feed / "Pour vous": a read-only preview, never contains answers.
progressRouter.get(
  "/recommendations",
  asyncHandler(async (req, res) => {
    const { count, ...rest } = recommendationsQuerySchema.parse(req.query);
    res.json(await recommend(req.user!.id, { count, ...rest }));
  }),
);

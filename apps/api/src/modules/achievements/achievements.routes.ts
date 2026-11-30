import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../lib/async-handler.js";
import { DEFAULT_TIMEZONE, timezoneSchema } from "../../lib/dates.js";
import { localeSchema } from "../../lib/i18n.js";
import { requireAuth } from "../../middleware/auth.js";
import { listAchievements } from "./achievements.service.js";

export const achievementsRouter = Router();

achievementsRouter.use(requireAuth);

const query = z.object({
  locale: localeSchema.default("fr"),
  timezone: timezoneSchema.default(DEFAULT_TIMEZONE),
});

achievementsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json({ items: await listAchievements(req.user!.id, query.parse(req.query)) });
  }),
);

import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../lib/async-handler.js";
import { localeSchema } from "../../lib/i18n.js";
import { optionalAuth } from "../../middleware/auth.js";
import { getCategory, listCategories } from "./categories.service.js";

export const categoriesRouter = Router();

const localeQuery = z.object({ locale: localeSchema.default("fr") });
const idOrSlugParam = z.string().trim().min(1).max(100);

// Public: the landing page shows categories. When a valid token is sent, progress is included.
categoriesRouter.get(
  "/",
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { locale } = localeQuery.parse(req.query);
    res.json({ items: await listCategories(locale, req.user?.id) });
  }),
);

categoriesRouter.get(
  "/:idOrSlug",
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { locale } = localeQuery.parse(req.query);
    const idOrSlug = idOrSlugParam.parse(req.params.idOrSlug);
    res.json(await getCategory(idOrSlug, locale, req.user?.id));
  }),
);

categoriesRouter.get(
  "/:idOrSlug/exams",
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { locale } = localeQuery.parse(req.query);
    const idOrSlug = idOrSlugParam.parse(req.params.idOrSlug);
    const category = await getCategory(idOrSlug, locale, req.user?.id);
    res.json({ items: category.exams });
  }),
);

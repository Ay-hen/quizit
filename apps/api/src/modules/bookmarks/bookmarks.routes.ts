import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../lib/async-handler.js";
import { localeSchema } from "../../lib/i18n.js";
import { paginationQuery } from "../../lib/pagination.js";
import { subcategoryNeedsCategory } from "../../lib/question-filters.js";
import { requireAuth } from "../../middleware/auth.js";
import { addBookmark, listBookmarks, removeBookmark } from "./bookmarks.service.js";

export const bookmarksRouter = Router();

bookmarksRouter.use(requireAuth);

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const listQuery = z
  .object({
    locale: localeSchema.default("fr"),
    category: slug.optional(),
    subcategory: slug.optional(),
    ...paginationQuery,
  })
  .refine(subcategoryNeedsCategory.check, {
    message: subcategoryNeedsCategory.message,
    path: ["category"],
  });

// The question is identified by its id or its code (for example JAVA-001).
const idOrCode = z.string().trim().min(1).max(64);
const addBody = z.object({ questionId: idOrCode }).strict();

bookmarksRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await listBookmarks(req.user!.id, listQuery.parse(req.query)));
  }),
);

bookmarksRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { questionId } = addBody.parse(req.body);
    res.status(201).json(await addBookmark(req.user!.id, questionId));
  }),
);

bookmarksRouter.delete(
  "/:idOrCode",
  asyncHandler(async (req, res) => {
    await removeBookmark(req.user!.id, idOrCode.parse(req.params.idOrCode));
    res.status(204).end();
  }),
);

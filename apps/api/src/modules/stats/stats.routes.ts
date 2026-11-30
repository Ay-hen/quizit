import { Router } from "express";
import { prisma } from "../../config/prisma.js";
import { asyncHandler } from "../../lib/async-handler.js";

export const statsRouter = Router();

// Real database counts for the landing page: never hardcoded.
statsRouter.get(
  "/public",
  asyncHandler(async (_req, res) => {
    const [questions, categories, subcategories, exams] = await Promise.all([
      prisma.question.count({ where: { isActive: true } }),
      prisma.category.count(),
      prisma.subcategory.count(),
      prisma.exam.count({ where: { isActive: true } }),
    ]);
    res.json({ questions, categories, subcategories, exams });
  }),
);

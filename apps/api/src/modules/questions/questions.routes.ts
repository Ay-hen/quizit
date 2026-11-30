import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../lib/async-handler.js";
import { localeSchema } from "../../lib/i18n.js";
import { requireAuth } from "../../middleware/auth.js";
import {
  getQuestion,
  listQuestions,
  listQuestionsQuery,
  reportQuestion,
  reportSchema,
} from "./questions.service.js";

export const questionsRouter = Router();

// The question bank requires a session (demo mode counts) to make bulk scraping harder.
questionsRouter.use(requireAuth);

const idOrCodeParam = z.string().trim().min(1).max(64);

questionsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await listQuestions(listQuestionsQuery.parse(req.query)));
  }),
);

questionsRouter.get(
  "/:idOrCode",
  asyncHandler(async (req, res) => {
    const locale = z.object({ locale: localeSchema.default("fr") }).parse(req.query).locale;
    const idOrCode = idOrCodeParam.parse(req.params.idOrCode);
    res.json(await getQuestion(idOrCode, locale));
  }),
);

questionsRouter.post(
  "/:idOrCode/report",
  asyncHandler(async (req, res) => {
    const idOrCode = idOrCodeParam.parse(req.params.idOrCode);
    const input = reportSchema.parse(req.body);
    res.status(201).json({ report: await reportQuestion(req.user!.id, idOrCode, input) });
  }),
);

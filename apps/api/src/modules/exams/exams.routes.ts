import { Router } from "express";
import { asyncHandler } from "../../lib/async-handler.js";
import { requireAuth } from "../../middleware/auth.js";
import { generateAdaptiveExam } from "../learning/adaptive-exam.service.js";
import { adaptiveGenerateSchema, generateStrategySchema } from "../learning/learning.schemas.js";
import {
  answerBodySchema,
  generateExamSchema,
  historyQuerySchema,
  submitBodySchema,
  uuidParam,
} from "./exams.schemas.js";
import {
  generateExam,
  getAttemptView,
  getResults,
  listHistory,
  saveAnswer,
  submitExam,
} from "./exams.service.js";

export const examsRouter = Router();

examsRouter.use(requireAuth);

examsRouter.post(
  "/generate",
  asyncHandler(async (req, res) => {
    // ?strategy=adaptive: the learning engine chooses the questions (see docs/learning-engine.md).
    const strategy = generateStrategySchema.parse(req.query.strategy);
    if (strategy === "adaptive") {
      const input = adaptiveGenerateSchema.parse(req.body ?? {});
      res.status(201).json(await generateAdaptiveExam(req.user!.id, input));
      return;
    }
    const input = generateExamSchema.parse(req.body);
    res.status(201).json(await generateExam(req.user!.id, input));
  }),
);

// Must be declared before "/:id".
examsRouter.get(
  "/history",
  asyncHandler(async (req, res) => {
    res.json(await listHistory(req.user!.id, historyQuerySchema.parse(req.query)));
  }),
);

examsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    res.json(await getAttemptView(req.user!.id, uuidParam.parse(req.params.id)));
  }),
);

examsRouter.put(
  "/:id/answers/:questionId",
  asyncHandler(async (req, res) => {
    const { optionId, timeSpentSeconds } = answerBodySchema.parse(req.body);
    res.json(
      await saveAnswer(
        req.user!.id,
        uuidParam.parse(req.params.id),
        uuidParam.parse(req.params.questionId),
        optionId,
        timeSpentSeconds,
      ),
    );
  }),
);

examsRouter.post(
  "/:id/submit",
  asyncHandler(async (req, res) => {
    const { timezone, expectedAnswers } = submitBodySchema.parse(req.body ?? {});
    res.json(
      await submitExam(req.user!.id, uuidParam.parse(req.params.id), { timezone, expectedAnswers }),
    );
  }),
);

examsRouter.get(
  "/:id/results",
  asyncHandler(async (req, res) => {
    res.json(await getResults(req.user!.id, uuidParam.parse(req.params.id)));
  }),
);

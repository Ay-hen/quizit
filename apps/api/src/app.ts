import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { achievementsRouter } from "./modules/achievements/achievements.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { bookmarksRouter } from "./modules/bookmarks/bookmarks.routes.js";
import { categoriesRouter } from "./modules/categories/categories.routes.js";
import { examsRouter } from "./modules/exams/exams.routes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { mistakesRouter } from "./modules/mistakes/mistakes.routes.js";
import { progressRouter } from "./modules/progress/progress.routes.js";
import { questionsRouter } from "./modules/questions/questions.routes.js";
import { statsRouter } from "./modules/stats/stats.routes.js";
import { usersRouter } from "./modules/users/users.routes.js";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.use("/api/health", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/categories", categoriesRouter);
  app.use("/api/questions", questionsRouter);
  app.use("/api/exams", examsRouter);
  app.use("/api/progress", progressRouter);
  app.use("/api/bookmarks", bookmarksRouter);
  app.use("/api/mistakes", mistakesRouter);
  app.use("/api/achievements", achievementsRouter);
  app.use("/api/stats", statsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

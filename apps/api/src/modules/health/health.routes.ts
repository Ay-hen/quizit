import { Router } from "express";
import type { HealthResponse } from "@qcm/shared";
import { isDatabaseUp } from "../../config/db.js";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  const dbUp = await isDatabaseUp();

  const body: HealthResponse = {
    status: dbUp ? "ok" : "degraded",
    uptimeSeconds: Math.round(process.uptime()),
    database: dbUp ? "up" : "down",
  };

  res.status(dbUp ? 200 : 503).json(body);
});

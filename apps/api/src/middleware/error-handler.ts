import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request",
        details: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return res
      .status(409)
      .json({ error: { code: "CONFLICT", message: "Resource already exists" } });
  }

  // body-parser errors (malformed JSON, payload too large)
  if (typeof err === "object" && err !== null && "type" in err) {
    const type = (err as { type: string }).type;
    if (type === "entity.parse.failed") {
      return res
        .status(400)
        .json({ error: { code: "INVALID_JSON", message: "Request body is not valid JSON" } });
    }
    if (type === "entity.too.large") {
      return res
        .status(413)
        .json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" } });
    }
  }

  console.error(err);
  res.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "Something went wrong" },
  });
}

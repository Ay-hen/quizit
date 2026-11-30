import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { asyncHandler } from "../../lib/async-handler.js";
import { localeSchema } from "../../lib/i18n.js";
import { requireAuth } from "../../middleware/auth.js";
import { toPublicUser } from "./user.dto.js";

export const usersRouter = Router();

// .strict() rejects unknown keys, so a client can never set role, email, isDemo, etc.
const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    avatarUrl: z
      .string()
      .trim()
      .max(500)
      .refine((value) => /^https:\/\//i.test(value), "avatarUrl must be an https URL")
      .nullable()
      .optional(),
    preferredLocale: localeSchema.optional(),
    theme: z.enum(["LIGHT", "DARK", "SYSTEM"]).optional(),
    dailyGoal: z.number().int().min(1).max(500).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");

async function loadCurrentUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw new AppError(401, "UNAUTHORIZED", "Account no longer exists");
  return user;
}

usersRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ user: toPublicUser(await loadCurrentUser(req.user!.id)) });
  }),
);

usersRouter.patch(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = updateProfileSchema.parse(req.body);
    const current = await loadCurrentUser(req.user!.id);
    if (current.isDemo) {
      throw new AppError(403, "DEMO_READ_ONLY", "The demo account cannot be modified");
    }
    const updated = await prisma.user.update({ where: { id: current.id }, data });
    res.json({ user: toPublicUser(updated) });
  }),
);

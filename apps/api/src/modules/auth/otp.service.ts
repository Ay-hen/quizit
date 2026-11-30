import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { generateOtpCode, hashOtp, otpMatches, type OtpPurposeName } from "../../lib/otp.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type IssueResult = { issued: true; code: string } | { issued: false; reason: "cooldown" | "hourly_limit" };

/**
 * Creates a fresh code for (user, purpose) and invalidates every earlier live one in the same
 * transaction. Returns the plain code ONLY so the caller can email it; it is never stored.
 * Too-frequent requests are skipped silently (the endpoints answer identically either way).
 */
export async function issueOtp(userId: string, purpose: OtpPurposeName, now = new Date()): Promise<IssueResult> {
  const [latest, sentLastHour] = await Promise.all([
    prisma.otpCode.findFirst({
      where: { userId, purpose },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.otpCode.count({ where: { userId, purpose, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } } }),
  ]);

  if (latest && now.getTime() - latest.createdAt.getTime() < env.OTP_RESEND_COOLDOWN_SECONDS * 1000) {
    return { issued: false, reason: "cooldown" };
  }
  if (sentLastHour >= env.OTP_MAX_SENDS_PER_HOUR) {
    return { issued: false, reason: "hourly_limit" };
  }

  const code = generateOtpCode();
  try {
    await prisma.$transaction([
      prisma.otpCode.updateMany({
        where: { userId, purpose, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      }),
      prisma.otpCode.create({
        data: {
          userId,
          purpose,
          codeHash: hashOtp(code, userId, purpose),
          expiresAt: new Date(now.getTime() + env.OTP_TTL_MINUTES * 60_000),
          maxAttempts: env.OTP_MAX_ATTEMPTS,
          createdAt: now,
        },
      }),
    ]);
  } catch (err) {
    // Two simultaneous requests: the partial unique index lets only one live code exist.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { issued: false, reason: "cooldown" };
    }
    throw err;
  }
  return { issued: true, code };
}

/**
 * Checks a submitted code. Returns true exactly once per code:
 *  - only the newest live code counts, an older one was invalidated when it was replaced;
 *  - every guess is counted BEFORE it is compared (atomic UPDATE), so parallel guesses cannot
 *    exceed the attempt limit, and a code is invalidated when its attempts run out;
 *  - a correct guess marks the code consumed with a conditional UPDATE, so two requests with the
 *    same correct code cannot both succeed (no reuse, no race).
 * The reason for a failure (wrong, expired, locked, none) is deliberately not exposed.
 */
export async function consumeOtp(
  userId: string,
  purpose: OtpPurposeName,
  code: string,
  now = new Date(),
): Promise<boolean> {
  const otp = await prisma.otpCode.findFirst({
    where: { userId, purpose, consumedAt: null, invalidatedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!otp || otp.expiresAt <= now) return false;

  const counted = await prisma.otpCode.updateMany({
    where: { id: otp.id, consumedAt: null, invalidatedAt: null, attempts: { lt: otp.maxAttempts } },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count === 0) return false;

  if (!otpMatches(code, userId, purpose, otp.codeHash)) {
    if (otp.attempts + 1 >= otp.maxAttempts) {
      await prisma.otpCode.updateMany({
        where: { id: otp.id, consumedAt: null },
        data: { invalidatedAt: now },
      });
    }
    return false;
  }

  const consumed = await prisma.otpCode.updateMany({
    where: { id: otp.id, consumedAt: null, invalidatedAt: null, expiresAt: { gt: now } },
    data: { consumedAt: now },
  });
  return consumed.count === 1;
}

/**
 * Same database work as a real check, for an email that has no account, so a response time
 * does not tell whether the address is registered.
 */
export async function decoyOtpLookup(purpose: OtpPurposeName): Promise<void> {
  await prisma.otpCode.findFirst({
    where: { userId: randomUUID(), purpose, consumedAt: null, invalidatedAt: null },
    orderBy: { createdAt: "desc" },
  });
}

/** Housekeeping: codes that can no longer be used are deleted after a day. */
export async function purgeExpiredOtps(now = new Date()): Promise<number> {
  const { count } = await prisma.otpCode.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - DAY_MS) } },
  });
  return count;
}

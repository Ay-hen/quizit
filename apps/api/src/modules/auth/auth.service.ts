import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { Prisma, type User } from "@prisma/client";
import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { accountExistsEmail, otpEmail, passwordChangedEmail } from "../../lib/email-templates.js";
import { AppError } from "../../lib/errors.js";
import { sendMailInBackground } from "../../lib/mailer.js";
import type { OtpPurposeName } from "../../lib/otp.js";
import { generateOpaqueToken, hashToken, signAccessToken } from "../../lib/tokens.js";
import { toPublicUser } from "../users/user.dto.js";
import type { LoginInput, RegisterInput } from "./auth.schemas.js";
import { consumeOtp, decoyOtpLookup, issueOtp } from "./otp.service.js";

const BCRYPT_ROUNDS = env.NODE_ENV === "test" ? 4 : 12;
const DAY_MS = 24 * 60 * 60 * 1000;

// Compared against when the email is unknown, so "no such user" and
// "wrong password" take about the same time.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", BCRYPT_ROUNDS);

// Nobody knows this password: demo accounts are only reachable through /auth/demo.
const DEMO_PASSWORD_HASH = bcrypt.hashSync(randomUUID(), BCRYPT_ROUNDS);

export type Session = {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: ReturnType<typeof toPublicUser>;
};

async function issueSession(user: User): Promise<Session> {
  // Defense in depth: no code path may open a session for an unverified account.
  if (!user.emailVerifiedAt) {
    throw new AppError(403, "EMAIL_NOT_VERIFIED", "Verify your email address to continue", { email: user.email });
  }
  const refreshToken = generateOpaqueToken();
  const refreshExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS);

  await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: hashToken(refreshToken), expiresAt: refreshExpiresAt },
  });

  return {
    accessToken: signAccessToken({ sub: user.id, role: user.role }),
    refreshToken,
    refreshExpiresAt,
    user: toPublicUser(user),
  };
}

// ------------------------------------------------------------------ one-time codes

/** What the client needs to show the code screen. Identical for every email, known or not. */
export type OtpChallenge = {
  email: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
};

function challengeFor(email: string): OtpChallenge {
  return {
    email,
    expiresInSeconds: env.OTP_TTL_MINUTES * 60,
    resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
  };
}

function invalidOtp() {
  // One answer for: wrong code, expired code, used code, too many attempts, unknown email.
  return new AppError(400, "INVALID_OTP", "This code is incorrect or has expired");
}

/** Creates a code and emails it without making the response wait for the mail provider. */
async function sendOtp(user: User, purpose: OtpPurposeName): Promise<void> {
  const result = await issueOtp(user.id, purpose);
  if (!result.issued) return;
  void sendMailInBackground(
    otpEmail({
      to: user.email,
      name: user.name,
      locale: user.preferredLocale,
      purpose,
      code: result.code,
      ttlMinutes: env.OTP_TTL_MINUTES,
    }),
  );
}

/**
 * Registration never opens a session. It creates an unverified account and emails a code.
 * The answer is the same whether the address is new, unverified or already registered, so the
 * endpoint cannot be used to find out who has an account.
 */
export async function registerUser(input: RegisterInput): Promise<OtpChallenge> {
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const existing = await prisma.user.findUnique({ where: { email: input.email } });

  if (existing) {
    if (!existing.emailVerifiedAt && !existing.isDemo) {
      // Credentials of a pending account are NOT replaced: otherwise someone could re-register a
      // victim's address with their own password and wait for the victim to verify it.
      await sendOtp(existing, "EMAIL_VERIFICATION");
    } else {
      void sendMailInBackground(
        accountExistsEmail({ to: existing.email, name: existing.name, locale: existing.preferredLocale }),
      );
    }
    return challengeFor(input.email);
  }

  let user: User;
  try {
    user = await prisma.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash,
        preferredLocale: input.preferredLocale,
      },
    });
  } catch (err) {
    // Lost a race with another registration of the same address: behave like the "existing" case.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return challengeFor(input.email);
    }
    throw err;
  }
  await sendOtp(user, "EMAIL_VERIFICATION");
  return challengeFor(input.email);
}

/** Valid code: the account is activated and the user is signed in. */
export async function verifyEmail(email: string, code: string): Promise<Session> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.isDemo || user.emailVerifiedAt) {
    await decoyOtpLookup("EMAIL_VERIFICATION");
    throw invalidOtp();
  }
  if (!(await consumeOtp(user.id, "EMAIL_VERIFICATION", code))) throw invalidOtp();

  const verified = await prisma.user.update({
    where: { id: user.id },
    data: { emailVerifiedAt: new Date() },
  });
  return issueSession(verified);
}

export async function resendVerification(email: string): Promise<OtpChallenge> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (user && !user.isDemo && !user.emailVerifiedAt) {
    await sendOtp(user, "EMAIL_VERIFICATION");
  } else {
    await decoyOtpLookup("EMAIL_VERIFICATION");
  }
  return challengeFor(email);
}

export async function loginUser(input: LoginInput): Promise<Session> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  if (!user) {
    await bcrypt.compare(input.password, DUMMY_HASH);
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  // The demo account has a random password nobody knows; it is only reachable via /auth/demo.
  if (!valid || user.isDemo) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  // Only revealed after the password was correct, so it tells nothing to someone who does not know it.
  if (!user.emailVerifiedAt) {
    await sendOtp(user, "EMAIL_VERIFICATION");
    throw new AppError(403, "EMAIL_NOT_VERIFIED", "Verify your email address to continue", {
      email: user.email,
      ...challengeFor(user.email),
    });
  }

  return issueSession(user);
}

/**
 * Every demo visitor gets their own throwaway account, so exams, answers and history
 * are never shared between visitors. Demo accounts older than a day are deleted
 * (their data goes with them through cascading deletes).
 */
export async function demoLogin(): Promise<Session> {
  await prisma.user
    .deleteMany({ where: { isDemo: true, createdAt: { lt: new Date(Date.now() - DAY_MS) } } })
    .catch((err: unknown) => console.warn("Demo cleanup failed", err));

  const user = await prisma.user.create({
    data: {
      email: `demo-${randomUUID()}@qcm.local`,
      name: "Demo",
      passwordHash: DEMO_PASSWORD_HASH,
      isDemo: true,
      emailVerifiedAt: new Date(),
    },
  });
  return issueSession(user);
}

/**
 * Refresh-token rotation: every refresh revokes the presented token and issues a new one.
 * Presenting an already-rotated token means it was copied somewhere, so all of that
 * user's sessions are revoked.
 */
export async function refreshSession(rawToken: string): Promise<Session> {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { user: true },
  });

  if (!record) {
    throw new AppError(401, "INVALID_REFRESH_TOKEN", "Invalid refresh token");
  }

  if (record.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw new AppError(401, "REFRESH_TOKEN_REUSED", "Session is no longer valid, please sign in again");
  }

  if (record.expiresAt <= new Date()) {
    throw new AppError(401, "REFRESH_TOKEN_EXPIRED", "Session expired, please sign in again");
  }

  // Only one concurrent request can win this update.
  const { count } = await prisma.refreshToken.updateMany({
    where: { id: record.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) {
    throw new AppError(401, "INVALID_REFRESH_TOKEN", "Invalid refresh token");
  }

  return issueSession(record.user);
}

export async function logoutSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(rawToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

// ------------------------------------------------------------ password recovery

/**
 * Step 1. Emails a 6-digit code. The answer is the same whether or not the address has an
 * account. Calling it again is the "resend" action (the cooldown is enforced server side).
 */
export async function requestPasswordReset(email: string): Promise<OtpChallenge> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (user && !user.isDemo) {
    await sendOtp(user, "PASSWORD_RESET");
  } else {
    await decoyOtpLookup("PASSWORD_RESET");
  }
  return challengeFor(email);
}

/**
 * Step 2. A valid code is exchanged once for a short-lived reset token (stored hashed, like
 * every opaque token). The token, not the code, authorizes choosing the new password.
 */
export async function verifyPasswordResetOtp(
  email: string,
  code: string,
): Promise<{ resetToken: string; expiresInSeconds: number }> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.isDemo) {
    await decoyOtpLookup("PASSWORD_RESET");
    throw invalidOtp();
  }
  if (!(await consumeOtp(user.id, "PASSWORD_RESET", code))) throw invalidOtp();

  const resetToken = generateOpaqueToken();
  const now = new Date();
  await prisma.$transaction([
    // A new grant replaces any earlier unused one.
    prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(resetToken),
        expiresAt: new Date(now.getTime() + env.RESET_GRANT_TTL_MINUTES * 60_000),
      },
    }),
  ]);
  return { resetToken, expiresInSeconds: env.RESET_GRANT_TTL_MINUTES * 60 };
}

/** Step 3. Sets the new password and signs the user out everywhere. */
export async function resetPassword(rawToken: string, newPassword: string): Promise<void> {
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { user: true },
  });

  if (!record || record.usedAt || record.expiresAt <= new Date()) {
    throw new AppError(400, "INVALID_RESET_TOKEN", "This reset session is invalid or has expired");
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // Only one request can spend the token.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count === 0) {
      throw new AppError(400, "INVALID_RESET_TOKEN", "This reset session is invalid or has expired");
    }
    await tx.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: now } });
    await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
    // The reset code went to this inbox, which proves ownership of the address.
    await tx.user.updateMany({ where: { id: record.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: now } });
    // Changing the password signs the user out everywhere (refresh tokens; access tokens expire within minutes).
    await tx.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: now } });
    // Any code still waiting is now meaningless.
    await tx.otpCode.updateMany({
      where: { userId: record.userId, consumedAt: null, invalidatedAt: null },
      data: { invalidatedAt: now },
    });
  });

  void sendMailInBackground(
    passwordChangedEmail({ to: record.user.email, name: record.user.name, locale: record.user.preferredLocale }),
  );
}

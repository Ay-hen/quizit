import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", async () => {
  const { createFakePrisma } = await import("../../test-utils/fake-prisma.js");
  return { prisma: createFakePrisma() };
});

import { prisma } from "../../config/prisma.js";
import { env } from "../../config/env.js";
import { setMailTransport, type Mail } from "../../lib/mailer.js";
import { generateOpaqueToken, hashToken } from "../../lib/tokens.js";
import type { FakePrisma } from "../../test-utils/fake-prisma.js";
import {
  loginUser,
  refreshSession,
  registerUser,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  verifyEmail,
  verifyPasswordResetOtp,
} from "./auth.service.js";

const db = prisma as unknown as FakePrisma;
const EMAIL = "student@example.com";
const PASSWORD = "correct-horse-battery";
const registration = { email: EMAIL, password: PASSWORD, name: "Student", preferredLocale: "en" as const };

let sent: Mail[] = [];
const codeIn = (mail: Mail | undefined) => {
  const match = mail?.text.match(/\b(\d{6})\b/);
  if (!match) throw new Error("no code in the email");
  return match[1]!;
};
const wrong = (code: string) => (code === "000000" ? "000001" : "000000");
const secondsLater = (s: number) => vi.setSystemTime(new Date(Date.now() + s * 1000));

async function seedUser(overrides: Record<string, unknown> = {}) {
  return db.user.create({
    data: {
      email: EMAIL,
      name: "Student",
      preferredLocale: "en",
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      emailVerifiedAt: new Date(),
      ...overrides,
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T09:00:00Z"));
  db.reset();
  sent = [];
  setMailTransport({ send: async (mail) => void sent.push(mail) });
});

afterEach(() => {
  vi.useRealTimers();
  setMailTransport(null);
});

describe("registration + email verification", () => {
  it("creates an unverified account, emails a 6-digit code and opens NO session", async () => {
    const challenge = await registerUser(registration);

    expect(challenge).toEqual({
      email: EMAIL,
      expiresInSeconds: env.OTP_TTL_MINUTES * 60,
      resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
    });
    expect(db.user.rows).toHaveLength(1);
    expect(db.user.rows[0].emailVerifiedAt).toBeNull();
    expect(db.user.rows[0].passwordHash).not.toContain(PASSWORD);
    expect(db.refreshToken.rows).toHaveLength(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(EMAIL);
    expect(codeIn(sent[0])).toMatch(/^\d{6}$/);
    // the stored OTP is a hash, not the code
    expect(JSON.stringify(db.otpCode.rows)).not.toContain(codeIn(sent[0]));
  });

  it("activates the account with the right code and signs the user in", async () => {
    await registerUser(registration);
    const session = await verifyEmail(EMAIL, codeIn(sent[0]));

    expect(session.accessToken).toBeTruthy();
    expect(session.user.emailVerified).toBe(true);
    expect(db.user.rows[0].emailVerifiedAt).toBeInstanceOf(Date);
    expect(db.refreshToken.rows).toHaveLength(1);
    expect(db.refreshToken.rows[0].tokenHash).toBe(hashToken(session.refreshToken));
  });

  it("rejects a wrong code, an expired code and a reused code with the same answer as an unknown email", async () => {
    await registerUser(registration);
    const code = codeIn(sent[0]);

    const wrongCode = await verifyEmail(EMAIL, wrong(code)).catch((e) => e);
    const unknownEmail = await verifyEmail("nobody@example.com", code).catch((e) => e);
    expect(wrongCode).toMatchObject({ status: 400, code: "INVALID_OTP" });
    expect(unknownEmail).toMatchObject({ status: 400, code: "INVALID_OTP" });
    expect(unknownEmail.message).toBe(wrongCode.message);

    await verifyEmail(EMAIL, code); // works
    await expect(verifyEmail(EMAIL, code)).rejects.toMatchObject({ code: "INVALID_OTP" }); // reuse
  });

  it("rejects the code after it expired", async () => {
    await registerUser(registration);
    const code = codeIn(sent[0]);
    secondsLater(env.OTP_TTL_MINUTES * 60 + 1);
    await expect(verifyEmail(EMAIL, code)).rejects.toMatchObject({ code: "INVALID_OTP" });
    expect(db.user.rows[0].emailVerifiedAt).toBeNull();
  });

  it("locks the code after too many wrong attempts, even for the right code", async () => {
    await registerUser(registration);
    const code = codeIn(sent[0]);
    for (let i = 0; i < env.OTP_MAX_ATTEMPTS; i++) {
      await expect(verifyEmail(EMAIL, wrong(code))).rejects.toMatchObject({ code: "INVALID_OTP" });
    }
    await expect(verifyEmail(EMAIL, code)).rejects.toMatchObject({ code: "INVALID_OTP" });
    expect(db.user.rows[0].emailVerifiedAt).toBeNull();
  });

  it("resend: respects the cooldown, then replaces the old code", async () => {
    await registerUser(registration);
    const first = codeIn(sent[0]);

    await resendVerification(EMAIL); // too soon: silently ignored
    expect(sent).toHaveLength(1);

    secondsLater(env.OTP_RESEND_COOLDOWN_SECONDS + 1);
    const challenge = await resendVerification(EMAIL);
    expect(sent).toHaveLength(2);
    expect(challenge.resendAfterSeconds).toBe(env.OTP_RESEND_COOLDOWN_SECONDS);

    const second = codeIn(sent[1]);
    if (first !== second) await expect(verifyEmail(EMAIL, first)).rejects.toMatchObject({ code: "INVALID_OTP" });
    await expect(verifyEmail(EMAIL, second)).resolves.toMatchObject({ accessToken: expect.any(String) });
  });

  it("registering an address that is already verified looks identical and changes nothing", async () => {
    const existing = await seedUser();
    const before = existing.passwordHash;

    const challenge = await registerUser({ ...registration, password: "attacker-chosen-password" });

    expect(challenge).toEqual({
      email: EMAIL,
      expiresInSeconds: env.OTP_TTL_MINUTES * 60,
      resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
    });
    expect(db.user.rows).toHaveLength(1);
    expect(db.user.rows[0].passwordHash).toBe(before);
    expect(db.otpCode.rows).toHaveLength(0);
    expect(sent).toHaveLength(1); // a "you already have an account" notice, no code
    expect(sent[0]!.text).not.toMatch(/\b\d{6}\b/);
  });

  it("re-registering a still-unverified address does NOT replace the password", async () => {
    await registerUser(registration);
    const hash = db.user.rows[0].passwordHash;
    secondsLater(env.OTP_RESEND_COOLDOWN_SECONDS + 1);

    await registerUser({ ...registration, password: "attacker-chosen-password" });

    expect(db.user.rows).toHaveLength(1);
    expect(db.user.rows[0].passwordHash).toBe(hash);
    expect(sent).toHaveLength(2); // a fresh code for the real owner
  });

  it("resend for an unknown address answers like a known one and sends nothing", async () => {
    const challenge = await resendVerification("nobody@example.com");
    expect(challenge.expiresInSeconds).toBe(env.OTP_TTL_MINUTES * 60);
    expect(sent).toHaveLength(0);
  });
});

describe("unverified accounts cannot get in", () => {
  it("login with the right password is refused with EMAIL_NOT_VERIFIED and sends a new code", async () => {
    await seedUser({ emailVerifiedAt: null });
    const error = await loginUser({ email: EMAIL, password: PASSWORD }).catch((e) => e);

    expect(error).toMatchObject({ status: 403, code: "EMAIL_NOT_VERIFIED" });
    expect(error.details).toMatchObject({ email: EMAIL });
    expect(db.refreshToken.rows).toHaveLength(0);
    expect(sent).toHaveLength(1);
  });

  it("login with a wrong password does not reveal that the account is unverified", async () => {
    await seedUser({ emailVerifiedAt: null });
    await expect(loginUser({ email: EMAIL, password: "wrong-password" })).rejects.toMatchObject({
      status: 401,
      code: "INVALID_CREDENTIALS",
    });
    expect(sent).toHaveLength(0);
  });

  it("a refresh token cannot be turned into a session for an unverified account", async () => {
    const user = await seedUser({ emailVerifiedAt: null });
    const token = generateOpaqueToken();
    await db.refreshToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000) },
    });
    await expect(refreshSession(token)).rejects.toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
  });

  it("a verified account logs in normally", async () => {
    await seedUser();
    await expect(loginUser({ email: EMAIL, password: PASSWORD })).resolves.toMatchObject({
      accessToken: expect.any(String),
    });
  });
});

describe("password recovery with a code, from start to finish", () => {
  const NEW_PASSWORD = "a-brand-new-password";

  it("code -> reset token -> new password -> old sessions revoked -> can log in", async () => {
    const user = await seedUser();
    // an existing session on another device
    const oldSession = await loginUser({ email: EMAIL, password: PASSWORD });

    // 1-4: request the code
    const challenge = await requestPasswordReset(EMAIL);
    expect(challenge.expiresInSeconds).toBe(env.OTP_TTL_MINUTES * 60);
    expect(sent).toHaveLength(1);
    const code = codeIn(sent[0]);

    // 5-6: a wrong code is refused, the right one gives a reset token
    await expect(verifyPasswordResetOtp(EMAIL, wrong(code))).rejects.toMatchObject({ code: "INVALID_OTP" });
    const { resetToken, expiresInSeconds } = await verifyPasswordResetOtp(EMAIL, code);
    expect(resetToken.length).toBeGreaterThan(30);
    expect(expiresInSeconds).toBe(env.RESET_GRANT_TTL_MINUTES * 60);
    // only the hash of the token is stored
    expect(JSON.stringify(db.passwordResetToken.rows)).not.toContain(resetToken);

    // the code cannot be reused
    await expect(verifyPasswordResetOtp(EMAIL, code)).rejects.toMatchObject({ code: "INVALID_OTP" });

    // 7-9: set the new password
    await resetPassword(resetToken, NEW_PASSWORD);

    // 10: every refresh token is revoked
    expect(db.refreshToken.rows.every((r) => r.revokedAt instanceof Date)).toBe(true);
    await expect(refreshSession(oldSession.refreshToken)).rejects.toMatchObject({ code: "REFRESH_TOKEN_REUSED" });

    // the new password works, the old one does not
    await expect(loginUser({ email: EMAIL, password: PASSWORD })).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(loginUser({ email: EMAIL, password: NEW_PASSWORD })).resolves.toMatchObject({
      accessToken: expect.any(String),
    });
    expect(await bcrypt.compare(NEW_PASSWORD, db.user.rows.find((r) => r.id === user.id)!.passwordHash)).toBe(true);

    // the reset token is single use
    await expect(resetPassword(resetToken, "yet-another-password")).rejects.toMatchObject({ code: "INVALID_RESET_TOKEN" });

    // the owner is told
    expect(sent[sent.length - 1]!.subject.toLowerCase()).toContain("password");
  });

  it("answers identically for an unknown email and sends nothing", async () => {
    await seedUser();
    const known = await requestPasswordReset(EMAIL);
    sent = [];
    const unknown = await requestPasswordReset("nobody@example.com");

    expect({ ...unknown, email: "" }).toEqual({ ...known, email: "" });
    expect(sent).toHaveLength(0);
    expect(db.otpCode.rows.every((r) => r.userId === db.user.rows[0].id)).toBe(true);
    await expect(verifyPasswordResetOtp("nobody@example.com", "123456")).rejects.toMatchObject({
      status: 400,
      code: "INVALID_OTP",
    });
  });

  it("an expired code cannot start a reset", async () => {
    await seedUser();
    await requestPasswordReset(EMAIL);
    const code = codeIn(sent[0]);
    secondsLater(env.OTP_TTL_MINUTES * 60 + 1);
    await expect(verifyPasswordResetOtp(EMAIL, code)).rejects.toMatchObject({ code: "INVALID_OTP" });
  });

  it("the reset token expires", async () => {
    await seedUser();
    await requestPasswordReset(EMAIL);
    const { resetToken } = await verifyPasswordResetOtp(EMAIL, codeIn(sent[0]));
    secondsLater(env.RESET_GRANT_TTL_MINUTES * 60 + 1);
    await expect(resetPassword(resetToken, NEW_PASSWORD)).rejects.toMatchObject({ code: "INVALID_RESET_TOKEN" });
  });

  it("a made-up token cannot reset anything", async () => {
    await seedUser();
    await expect(resetPassword(generateOpaqueToken(), NEW_PASSWORD)).rejects.toMatchObject({
      code: "INVALID_RESET_TOKEN",
    });
  });

  it("a verification code cannot be used for password recovery", async () => {
    await seedUser({ emailVerifiedAt: null });
    await registerUser(registration); // unverified existing: sends a verification code
    const verificationCode = codeIn(sent[0]);
    await expect(verifyPasswordResetOtp(EMAIL, verificationCode)).rejects.toMatchObject({ code: "INVALID_OTP" });
  });

  it("proving ownership of the inbox also verifies a still-unverified account", async () => {
    await seedUser({ emailVerifiedAt: null });
    await requestPasswordReset(EMAIL);
    const { resetToken } = await verifyPasswordResetOtp(EMAIL, codeIn(sent[0]));
    await resetPassword(resetToken, NEW_PASSWORD);
    expect(db.user.rows[0].emailVerifiedAt).toBeInstanceOf(Date);
    await expect(loginUser({ email: EMAIL, password: NEW_PASSWORD })).resolves.toBeTruthy();
  });

  it("a successful reset invalidates any code that was still waiting", async () => {
    await seedUser();
    await requestPasswordReset(EMAIL);
    const code = codeIn(sent[0]);
    const { resetToken } = await verifyPasswordResetOtp(EMAIL, code);
    secondsLater(env.OTP_RESEND_COOLDOWN_SECONDS + 1);
    await requestPasswordReset(EMAIL); // a second code is issued
    await resetPassword(resetToken, NEW_PASSWORD);
    const live = db.otpCode.rows.filter((r) => !r.consumedAt && !r.invalidatedAt);
    expect(live).toHaveLength(0);
  });
});

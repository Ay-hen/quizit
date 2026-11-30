import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", () => ({
  prisma: {
    user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
    refreshToken: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    passwordResetToken: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    otpCode: { findFirst: vi.fn(), count: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));

import { prisma } from "../../config/prisma.js";
import { hashToken } from "../../lib/tokens.js";
import { demoLogin, loginUser, logoutSession, refreshSession, resetPassword } from "./auth.service.js";

const db = prisma as unknown as {
  user: Record<string, ReturnType<typeof vi.fn>>;
  refreshToken: Record<string, ReturnType<typeof vi.fn>>;
  passwordResetToken: Record<string, ReturnType<typeof vi.fn>>;
  $transaction: ReturnType<typeof vi.fn>;
};

const baseUser = {
  id: "u1",
  email: "a@b.co",
  name: "Ayoub",
  passwordHash: bcrypt.hashSync("correct-password", 4),
  emailVerifiedAt: new Date(),
  avatarUrl: null,
  role: "USER",
  isDemo: false,
  preferredLocale: "fr",
  theme: "SYSTEM",
  dailyGoal: 10,
  createdAt: new Date(),
  updatedAt: new Date(),
};

beforeEach(() => {
  vi.clearAllMocks();
  db.refreshToken.create.mockResolvedValue({});
});

describe("loginUser", () => {
  it("returns tokens and a user without passwordHash on success", async () => {
    db.user.findUnique.mockResolvedValue(baseUser);
    const session = await loginUser({ email: "a@b.co", password: "correct-password" });

    expect(session.accessToken).toBeTruthy();
    expect(session.refreshToken).toBeTruthy();
    expect(JSON.stringify(session.user)).not.toContain("passwordHash");

    // only the hash of the refresh token is stored
    const stored = db.refreshToken.create.mock.calls[0][0].data;
    expect(stored.tokenHash).toBe(hashToken(session.refreshToken));
    expect(JSON.stringify(stored)).not.toContain(session.refreshToken);
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    db.user.findUnique.mockResolvedValueOnce(baseUser);
    const wrongPassword = await loginUser({ email: "a@b.co", password: "nope" }).catch((e) => e);

    db.user.findUnique.mockResolvedValueOnce(null);
    const unknownEmail = await loginUser({ email: "x@y.co", password: "nope" }).catch((e) => e);

    expect(wrongPassword.code).toBe("INVALID_CREDENTIALS");
    expect(unknownEmail.code).toBe("INVALID_CREDENTIALS");
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.message).toBe(wrongPassword.message);
  });

  it("refuses an unverified account even with the right password", async () => {
    db.user.findUnique.mockResolvedValue({ ...baseUser, emailVerifiedAt: null });
    await expect(loginUser({ email: "a@b.co", password: "correct-password" })).rejects.toMatchObject({
      status: 403,
      code: "EMAIL_NOT_VERIFIED",
    });
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });

  it("does not allow logging in to the demo account with a password", async () => {
    db.user.findUnique.mockResolvedValue({ ...baseUser, isDemo: true });
    await expect(loginUser({ email: "a@b.co", password: "correct-password" })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
  });
});

describe("refreshSession", () => {
  const future = new Date(Date.now() + 60_000);

  it("rejects an unknown token", async () => {
    db.refreshToken.findUnique.mockResolvedValue(null);
    await expect(refreshSession("unknown")).rejects.toMatchObject({ code: "INVALID_REFRESH_TOKEN" });
  });

  it("rotates a valid token: revokes the old one and issues a new one", async () => {
    db.refreshToken.findUnique.mockResolvedValue({
      id: "t1", userId: "u1", revokedAt: null, expiresAt: future, user: baseUser,
    });
    db.refreshToken.updateMany.mockResolvedValue({ count: 1 });

    const session = await refreshSession("old-token");

    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "t1", revokedAt: null } }),
    );
    expect(session.refreshToken).not.toBe("old-token");
    expect(db.refreshToken.create).toHaveBeenCalledTimes(1);
  });

  it("treats reuse of a rotated token as theft and revokes every session of that user", async () => {
    db.refreshToken.findUnique.mockResolvedValue({
      id: "t1", userId: "u1", revokedAt: new Date(), expiresAt: future, user: baseUser,
    });
    db.refreshToken.updateMany.mockResolvedValue({ count: 3 });

    await expect(refreshSession("stolen")).rejects.toMatchObject({ code: "REFRESH_TOKEN_REUSED" });
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "u1", revokedAt: null } }),
    );
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });

  it("rejects an expired token", async () => {
    db.refreshToken.findUnique.mockResolvedValue({
      id: "t1", userId: "u1", revokedAt: null, expiresAt: new Date(Date.now() - 1000), user: baseUser,
    });
    await expect(refreshSession("old")).rejects.toMatchObject({ code: "REFRESH_TOKEN_EXPIRED" });
  });

  it("loses the race if another request already rotated the token", async () => {
    db.refreshToken.findUnique.mockResolvedValue({
      id: "t1", userId: "u1", revokedAt: null, expiresAt: future, user: baseUser,
    });
    db.refreshToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(refreshSession("tok")).rejects.toMatchObject({ code: "INVALID_REFRESH_TOKEN" });
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });
});

describe("logoutSession", () => {
  it("does nothing without a token", async () => {
    await logoutSession(undefined);
    expect(db.refreshToken.updateMany).not.toHaveBeenCalled();
  });
});

describe("resetPassword", () => {
  it("rejects unknown, used and expired tokens with the same error", async () => {
    db.passwordResetToken.findUnique.mockResolvedValueOnce(null);
    await expect(resetPassword("t", "new-password-123")).rejects.toMatchObject({ code: "INVALID_RESET_TOKEN" });

    db.passwordResetToken.findUnique.mockResolvedValueOnce({
      userId: "u1", usedAt: new Date(), expiresAt: new Date(Date.now() + 1000),
    });
    await expect(resetPassword("t", "new-password-123")).rejects.toMatchObject({ code: "INVALID_RESET_TOKEN" });

    db.passwordResetToken.findUnique.mockResolvedValueOnce({
      userId: "u1", usedAt: null, expiresAt: new Date(Date.now() - 1000),
    });
    await expect(resetPassword("t", "new-password-123")).rejects.toMatchObject({ code: "INVALID_RESET_TOKEN" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("demoLogin", () => {
  it("creates a separate throwaway account for every visitor", async () => {
    db.user.deleteMany.mockResolvedValue({ count: 0 });
    db.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...baseUser,
      ...data,
      id: `demo-${Math.random()}`,
    }));

    const first = await demoLogin();
    const second = await demoLogin();

    const emails = db.user.create.mock.calls.map((call) => call[0].data.email);
    expect(emails[0]).not.toBe(emails[1]);
    expect(db.user.create.mock.calls[0][0].data.isDemo).toBe(true);
    // demo visitors skip the email step (they have no mailbox)
    expect(db.user.create.mock.calls[0][0].data.emailVerifiedAt).toBeInstanceOf(Date);
    expect(first.user.id).not.toBe(second.user.id);
  });

  it("cleans up demo accounts older than a day, and only demo accounts", async () => {
    db.user.deleteMany.mockResolvedValue({ count: 2 });
    db.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...baseUser,
      ...data,
    }));

    await demoLogin();

    const where = db.user.deleteMany.mock.calls[0][0].where;
    expect(where.isDemo).toBe(true);
    expect(where.createdAt.lt.getTime()).toBeLessThan(Date.now() - 23 * 60 * 60 * 1000);
  });

  it("still works if the cleanup fails", async () => {
    db.user.deleteMany.mockRejectedValue(new Error("db busy"));
    db.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...baseUser,
      ...data,
    }));
    await expect(demoLogin()).resolves.toMatchObject({ accessToken: expect.any(String) });
  });
});

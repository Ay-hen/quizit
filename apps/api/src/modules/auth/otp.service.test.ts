import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", async () => {
  const { createFakePrisma } = await import("../../test-utils/fake-prisma.js");
  return { prisma: createFakePrisma() };
});

import { prisma } from "../../config/prisma.js";
import { env } from "../../config/env.js";
import type { FakePrisma } from "../../test-utils/fake-prisma.js";
import { consumeOtp, issueOtp, purgeExpiredOtps } from "./otp.service.js";

const db = prisma as unknown as FakePrisma;
const USER = "11111111-1111-1111-1111-111111111111";
const T0 = new Date("2026-01-01T10:00:00Z");
const after = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function wrongCode(code: string) {
  return code === "000000" ? "000001" : "000000";
}

beforeEach(() => db.reset());

describe("issueOtp", () => {
  it("stores only a hash, with an expiry and an attempt budget", async () => {
    const result = await issueOtp(USER, "EMAIL_VERIFICATION", T0);
    expect(result.issued).toBe(true);
    if (!result.issued) return;

    expect(result.code).toMatch(/^\d{6}$/);
    const [row] = db.otpCode.rows;
    expect(JSON.stringify(row)).not.toContain(result.code);
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.expiresAt.getTime()).toBe(T0.getTime() + env.OTP_TTL_MINUTES * 60_000);
    expect(row.maxAttempts).toBe(env.OTP_MAX_ATTEMPTS);
    expect(row.attempts).toBe(0);
  });

  it("invalidates the previous code when a new one is issued", async () => {
    const first = await issueOtp(USER, "EMAIL_VERIFICATION", T0);
    const second = await issueOtp(USER, "EMAIL_VERIFICATION", after(env.OTP_RESEND_COOLDOWN_SECONDS + 1));
    if (!first.issued || !second.issued) throw new Error("both codes should have been issued");

    expect(db.otpCode.rows).toHaveLength(2);
    expect(db.otpCode.rows.filter((r) => !r.invalidatedAt && !r.consumedAt)).toHaveLength(1);

    const now = after(env.OTP_RESEND_COOLDOWN_SECONDS + 2);
    // the old code no longer works, the new one does
    if (first.code !== second.code) expect(await consumeOtp(USER, "EMAIL_VERIFICATION", first.code, now)).toBe(false);
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", second.code, now)).toBe(true);
  });

  it("does not issue a new code during the resend cooldown", async () => {
    await issueOtp(USER, "EMAIL_VERIFICATION", T0);
    const again = await issueOtp(USER, "EMAIL_VERIFICATION", after(env.OTP_RESEND_COOLDOWN_SECONDS - 1));
    expect(again).toEqual({ issued: false, reason: "cooldown" });
    expect(db.otpCode.rows).toHaveLength(1);
  });

  it("caps the number of codes per hour", async () => {
    let t = 0;
    for (let i = 0; i < env.OTP_MAX_SENDS_PER_HOUR; i++) {
      expect((await issueOtp(USER, "PASSWORD_RESET", after(t))).issued).toBe(true);
      t += env.OTP_RESEND_COOLDOWN_SECONDS + 1;
    }
    expect(await issueOtp(USER, "PASSWORD_RESET", after(t))).toEqual({ issued: false, reason: "hourly_limit" });
    // an hour after the first one, sending works again
    expect((await issueOtp(USER, "PASSWORD_RESET", after(3600 + t))).issued).toBe(true);
  });

  it("keeps purposes separate", async () => {
    await issueOtp(USER, "EMAIL_VERIFICATION", T0);
    const reset = await issueOtp(USER, "PASSWORD_RESET", T0);
    expect(reset.issued).toBe(true);
    expect(db.otpCode.rows.filter((r) => !r.invalidatedAt)).toHaveLength(2);
  });
});

describe("consumeOtp", () => {
  async function issue(purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET" = "EMAIL_VERIFICATION") {
    const r = await issueOtp(USER, purpose, T0);
    if (!r.issued) throw new Error("not issued");
    return r.code;
  }

  it("accepts the right code once, then refuses it (no reuse)", async () => {
    const code = await issue();
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", code, after(10))).toBe(true);
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", code, after(11))).toBe(false);
    expect(db.otpCode.rows[0].consumedAt).toBeInstanceOf(Date);
  });

  it("only one of two simultaneous requests with the same correct code wins", async () => {
    const code = await issue();
    const results = await Promise.all([
      consumeOtp(USER, "EMAIL_VERIFICATION", code, after(10)),
      consumeOtp(USER, "EMAIL_VERIFICATION", code, after(10)),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("rejects an expired code, even the correct one", async () => {
    const code = await issue();
    const justAfterExpiry = after(env.OTP_TTL_MINUTES * 60 + 1);
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", code, justAfterExpiry)).toBe(false);
  });

  it("accepts the code right until it expires", async () => {
    const code = await issue();
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", code, after(env.OTP_TTL_MINUTES * 60 - 1))).toBe(true);
  });

  it("counts every wrong guess and locks the code when the attempts run out", async () => {
    const code = await issue();
    for (let i = 0; i < env.OTP_MAX_ATTEMPTS; i++) {
      expect(await consumeOtp(USER, "EMAIL_VERIFICATION", wrongCode(code), after(5))).toBe(false);
    }
    expect(db.otpCode.rows[0].attempts).toBe(env.OTP_MAX_ATTEMPTS);
    expect(db.otpCode.rows[0].invalidatedAt).toBeInstanceOf(Date);
    // the correct code no longer works after the lock
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", code, after(6))).toBe(false);
  });

  it("allows the correct code on the last permitted attempt", async () => {
    const code = await issue();
    for (let i = 0; i < env.OTP_MAX_ATTEMPTS - 1; i++) {
      await consumeOtp(USER, "EMAIL_VERIFICATION", wrongCode(code), after(5));
    }
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", code, after(6))).toBe(true);
  });

  it("parallel guesses cannot exceed the attempt limit", async () => {
    const code = await issue();
    await Promise.all(Array.from({ length: 30 }, () => consumeOtp(USER, "EMAIL_VERIFICATION", wrongCode(code), after(5))));
    expect(db.otpCode.rows[0].attempts).toBeLessThanOrEqual(env.OTP_MAX_ATTEMPTS);
  });

  it("a code for one purpose or one user is useless for another", async () => {
    const code = await issue("EMAIL_VERIFICATION");
    expect(await consumeOtp(USER, "PASSWORD_RESET", code, after(5))).toBe(false);
    expect(await consumeOtp("22222222-2222-2222-2222-222222222222", "EMAIL_VERIFICATION", code, after(5))).toBe(false);
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", code, after(5))).toBe(true);
  });

  it("returns false (and does not throw) when there is no code", async () => {
    expect(await consumeOtp(USER, "EMAIL_VERIFICATION", "123456", T0)).toBe(false);
  });
});

describe("purgeExpiredOtps", () => {
  it("deletes only codes that expired more than a day ago", async () => {
    await issueOtp(USER, "EMAIL_VERIFICATION", T0);
    await issueOtp(USER, "PASSWORD_RESET", T0);
    db.otpCode.rows[0].expiresAt = new Date(T0.getTime() - 25 * 3600_000);
    expect(await purgeExpiredOtps(T0)).toBe(1);
    expect(db.otpCode.rows).toHaveLength(1);
  });
});

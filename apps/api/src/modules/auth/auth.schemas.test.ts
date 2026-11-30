import { describe, expect, it } from "vitest";
import { loginSchema, registerSchema, resendOtpSchema, resetPasswordSchema, verifyOtpSchema } from "./auth.schemas.js";

describe("registerSchema", () => {
  it("normalizes the email and applies the default locale", () => {
    const parsed = registerSchema.parse({
      email: "  Ayoub@Example.COM ",
      password: "long-enough-password",
      name: "Ayoub",
    });
    expect(parsed.email).toBe("ayoub@example.com");
    expect(parsed.preferredLocale).toBe("fr");
  });

  it("rejects short passwords", () => {
    expect(registerSchema.safeParse({ email: "a@b.co", password: "short", name: "Ayoub" }).success).toBe(false);
  });

  it("rejects passwords over 72 bytes (bcrypt limit), counting multibyte characters", () => {
    const tooLong = "é".repeat(40); // 80 bytes
    expect(registerSchema.safeParse({ email: "a@b.co", password: tooLong, name: "Ayoub" }).success).toBe(false);
  });

  it("rejects invalid emails and locales", () => {
    expect(registerSchema.safeParse({ email: "nope", password: "long-enough-password", name: "Ayoub" }).success).toBe(false);
    expect(
      registerSchema.safeParse({ email: "a@b.co", password: "long-enough-password", name: "Ayoub", preferredLocale: "es" }).success,
    ).toBe(false);
  });
});

describe("loginSchema / resetPasswordSchema", () => {
  it("does not apply the password policy to login (old accounts must still sign in)", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
  });

  it("applies the password policy when resetting", () => {
    expect(resetPasswordSchema.safeParse({ token: "t".repeat(30), password: "short" }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ token: "t".repeat(30), password: "long-enough-password" }).success).toBe(true);
  });
});

describe("verifyOtpSchema", () => {
  it("accepts exactly 6 digits, keeps leading zeros and normalizes the email", () => {
    expect(verifyOtpSchema.parse({ email: " A@B.co ", code: " 012345 " })).toEqual({ email: "a@b.co", code: "012345" });
  });

  it("rejects anything that is not 6 digits", () => {
    for (const code of ["12345", "1234567", "12345a", "", "123 456", "000000 "+"0"]) {
      expect(verifyOtpSchema.safeParse({ email: "a@b.co", code }).success).toBe(false);
    }
  });

  it("rejects a missing or invalid email", () => {
    expect(verifyOtpSchema.safeParse({ code: "123456" }).success).toBe(false);
    expect(verifyOtpSchema.safeParse({ email: "nope", code: "123456" }).success).toBe(false);
    expect(resendOtpSchema.safeParse({ email: "nope" }).success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { generateOtpCode, hashOtp, isWellFormedOtp, otpMatches } from "./otp.js";

describe("generateOtpCode", () => {
  it("always returns exactly 6 digits, keeping leading zeros", () => {
    expect(generateOtpCode(() => 0)).toBe("000000");
    expect(generateOtpCode(() => 42)).toBe("000042");
    expect(generateOtpCode(() => 999_999)).toBe("999999");
    for (let i = 0; i < 500; i++) expect(generateOtpCode()).toMatch(/^\d{6}$/);
  });

  it("asks the RNG for the full 000000-999999 range", () => {
    let requested = 0;
    generateOtpCode((max) => ((requested = max), 0));
    expect(requested).toBe(1_000_000);
  });

  it("is not constant", () => {
    const codes = new Set(Array.from({ length: 50 }, () => generateOtpCode()));
    expect(codes.size).toBeGreaterThan(40);
  });
});

describe("hashOtp / otpMatches", () => {
  const user = "11111111-1111-1111-1111-111111111111";

  it("never contains the code and is a hex digest", () => {
    const hash = hashOtp("123456", user, "EMAIL_VERIFICATION");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("123456");
  });

  it("accepts the right code and rejects any other", () => {
    const hash = hashOtp("123456", user, "EMAIL_VERIFICATION");
    expect(otpMatches("123456", user, "EMAIL_VERIFICATION", hash)).toBe(true);
    expect(otpMatches("123457", user, "EMAIL_VERIFICATION", hash)).toBe(false);
    expect(otpMatches("000000", user, "EMAIL_VERIFICATION", hash)).toBe(false);
  });

  it("is bound to the user and to the purpose", () => {
    const hash = hashOtp("123456", user, "EMAIL_VERIFICATION");
    expect(otpMatches("123456", "22222222-2222-2222-2222-222222222222", "EMAIL_VERIFICATION", hash)).toBe(false);
    expect(otpMatches("123456", user, "PASSWORD_RESET", hash)).toBe(false);
  });

  it("does not throw on a malformed stored hash", () => {
    expect(otpMatches("123456", user, "EMAIL_VERIFICATION", "not-hex")).toBe(false);
    expect(otpMatches("123456", user, "EMAIL_VERIFICATION", "")).toBe(false);
  });
});

describe("isWellFormedOtp", () => {
  it("only accepts 6 digits", () => {
    expect(isWellFormedOtp("012345")).toBe(true);
    for (const bad of ["12345", "1234567", "12345a", "12 345", "", "１２３４５６"]) {
      expect(isWellFormedOtp(bad)).toBe(false);
    }
  });
});

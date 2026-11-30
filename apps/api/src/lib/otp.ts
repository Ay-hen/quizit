import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";

export type OtpPurposeName = "EMAIL_VERIFICATION" | "PASSWORD_RESET";

export const OTP_LENGTH = 6;
const OTP_PATTERN = new RegExp(`^\\d{${OTP_LENGTH}}$`);

export function isWellFormedOtp(code: string): boolean {
  return OTP_PATTERN.test(code);
}

/** Uniformly random 6-digit code from the OS CSPRNG (leading zeros kept). */
export function generateOtpCode(random: (maxExclusive: number) => number = (max) => randomInt(0, max)): string {
  return String(random(10 ** OTP_LENGTH)).padStart(OTP_LENGTH, "0");
}

// A 6-digit code has only a million possibilities, so a plain hash would be reversible in
// milliseconds if the table leaked. An HMAC keyed with a server secret is not.
function hmacKey(): Buffer {
  return createHmac("sha256", "qcm-otp-key-v1")
    .update(env.OTP_HMAC_SECRET ?? env.JWT_ACCESS_SECRET)
    .digest();
}

/** Bound to the user and the purpose, so a code is useless for another account or flow. */
export function hashOtp(code: string, userId: string, purpose: OtpPurposeName): string {
  return createHmac("sha256", hmacKey()).update(`${purpose}:${userId}:${code}`).digest("hex");
}

export function otpMatches(
  code: string,
  userId: string,
  purpose: OtpPurposeName,
  storedHash: string,
): boolean {
  const a = Buffer.from(hashOtp(code, userId, purpose), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

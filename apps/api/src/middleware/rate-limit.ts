import type { Request } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: () => env.NODE_ENV === "test",
  message: { error: { code: "RATE_LIMITED", message: "Too many attempts, try again later" } },
});

const rateLimited = { error: { code: "RATE_LIMITED", message: "Too many attempts, try again later" } };

/** The email being targeted, so limits also hold against attackers who rotate IP addresses. */
function emailKey(req: Request): string {
  const email: unknown = req.body?.email;
  return typeof email === "string" && email.length > 0 && email.length <= 254
    ? `email:${email.trim().toLowerCase()}`
    : `ip:${req.ip ?? "unknown"}`;
}

const base = {
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: () => env.NODE_ENV === "test",
  message: rateLimited,
} as const;

// Sending a code costs money and can be used to spam an inbox: tight, per IP and per address.
export const otpSendIpLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 15 });
export const otpSendEmailLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 6, keyGenerator: emailKey });

// Guessing a 6-digit code: per IP, and per address so it cannot be spread over many IPs.
// (Each code is also limited by its own attempt counter, see OTP_MAX_ATTEMPTS.)
export const otpVerifyIpLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 30 });
export const otpVerifyEmailLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 12, keyGenerator: emailKey });

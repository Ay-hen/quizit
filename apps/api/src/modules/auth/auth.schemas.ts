import { z } from "zod";
import { localeSchema } from "../../lib/i18n.js";

const email = z.string().trim().toLowerCase().email().max(254);

// bcrypt only uses the first 72 bytes, so longer passwords are rejected instead of silently truncated.
const newPassword = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password is too long");

export const registerSchema = z.object({
  email,
  password: newPassword,
  name: z.string().trim().min(2).max(80),
  preferredLocale: localeSchema.default("fr"),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
});

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: newPassword,
});

// Shape only: a malformed code is a 400, a well-formed wrong one is INVALID_OTP.
const otpCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "The code has 6 digits");

export const verifyOtpSchema = z.object({ email, code: otpCode });
export const resendOtpSchema = z.object({ email });

export type RegisterInput = z.infer<typeof registerSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

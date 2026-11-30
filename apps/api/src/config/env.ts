import { z } from "zod";

/** Docker compose passes unset variables as empty strings; treat those as "not set". */
const optional = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  });

const flag = z
  .enum(["true", "false", "1", "0"])
  .default("false")
  .transform((value) => value === "true" || value === "1");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    CLIENT_URL: z.string().url().default("http://localhost:5173"),
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(15),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

    // ---- one-time codes (email verification and password recovery)
    OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(600).default(60),
    OTP_MAX_SENDS_PER_HOUR: z.coerce.number().int().min(1).max(50).default(5),
    // Optional dedicated secret for hashing codes; falls back to a key derived from JWT_ACCESS_SECRET.
    OTP_HMAC_SECRET: optional,
    // How long the "code verified" grant for choosing a new password stays valid.
    RESET_GRANT_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),

    // ---- email delivery
    // console: prints the message to the API log (development only, refused in production).
    // smtp:    any SMTP server or relay (Brevo, Mailgun, SendGrid, Amazon SES, Resend SMTP, Mailpit...).
    // resend:  Resend HTTP API.
    EMAIL_PROVIDER: z.enum(["console", "smtp", "resend"]).default("console"),
    EMAIL_FROM: z.string().trim().min(3).default("QuizIT <no-reply@quizit.local>"),
    APP_NAME: z.string().trim().min(1).default("QuizIT"),
    SMTP_HOST: optional,
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_SECURE: flag,
    SMTP_USER: optional,
    SMTP_PASS: optional,
    RESEND_API_KEY: optional,
  })
  .superRefine((value, ctx) => {
    if (value.EMAIL_PROVIDER === "smtp" && !value.SMTP_HOST) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["SMTP_HOST"], message: "SMTP_HOST is required when EMAIL_PROVIDER=smtp" });
    }
    if (value.EMAIL_PROVIDER === "resend" && !value.RESEND_API_KEY) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["RESEND_API_KEY"], message: "RESEND_API_KEY is required when EMAIL_PROVIDER=resend" });
    }
    if (value.NODE_ENV === "production" && value.EMAIL_PROVIDER === "console") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["EMAIL_PROVIDER"],
        message: "EMAIL_PROVIDER=console is not allowed in production (codes would never reach users). Use smtp or resend.",
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables:");
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
import { Router, type Response } from "express";
import { env } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { asyncHandler } from "../../lib/async-handler.js";
import {
  authLimiter,
  otpSendEmailLimiter,
  otpSendIpLimiter,
  otpVerifyEmailLimiter,
  otpVerifyIpLimiter,
} from "../../middleware/rate-limit.js";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendOtpSchema,
  resetPasswordSchema,
  verifyOtpSchema,
} from "./auth.schemas.js";
import {
  demoLogin,
  loginUser,
  logoutSession,
  refreshSession,
  registerUser,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  verifyEmail,
  verifyPasswordResetOtp,
  type Session,
} from "./auth.service.js";

export const authRouter = Router();

const REFRESH_COOKIE = "qcm_refresh";

const cookieBase = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/api/auth",
} as const;

function sendSession(res: Response, session: Session, status = 200) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    ...cookieBase,
    expires: session.refreshExpiresAt,
  });
  res.status(status).json({ accessToken: session.accessToken, user: session.user });
}

// Registration does not sign anyone in: it emails a 6-digit code, and POST /verify-email
// (the correct code) is what activates the account and opens the session.
authRouter.post(
  "/register",
  authLimiter,
  otpSendIpLimiter,
  otpSendEmailLimiter,
  asyncHandler(async (req, res) => {
    const input = registerSchema.parse(req.body);
    res.status(202).json(await registerUser(input));
  }),
);

authRouter.post(
  "/verify-email",
  otpVerifyIpLimiter,
  otpVerifyEmailLimiter,
  asyncHandler(async (req, res) => {
    const { email, code } = verifyOtpSchema.parse(req.body);
    sendSession(res, await verifyEmail(email, code));
  }),
);

authRouter.post(
  "/resend-verification",
  otpSendIpLimiter,
  otpSendEmailLimiter,
  asyncHandler(async (req, res) => {
    const { email } = resendOtpSchema.parse(req.body);
    res.status(202).json(await resendVerification(email));
  }),
);

authRouter.post(
  "/login",
  authLimiter,
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body);
    sendSession(res, await loginUser(input));
  }),
);

authRouter.post(
  "/demo",
  authLimiter,
  asyncHandler(async (_req, res) => {
    sendSession(res, await demoLogin());
  }),
);

authRouter.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== "string" || token.length === 0) {
      throw new AppError(401, "NO_REFRESH_TOKEN", "No active session");
    }
    try {
      sendSession(res, await refreshSession(token));
    } catch (err) {
      if (err instanceof AppError) res.clearCookie(REFRESH_COOKIE, cookieBase);
      throw err;
    }
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    await logoutSession(typeof token === "string" ? token : undefined);
    res.clearCookie(REFRESH_COOKIE, cookieBase);
    res.status(204).end();
  }),
);

authRouter.post(
  "/forgot-password",
  otpSendIpLimiter,
  otpSendEmailLimiter,
  asyncHandler(async (req, res) => {
    const { email } = forgotPasswordSchema.parse(req.body);
    // Same 202 body whether or not an account exists. Calling it again resends a new code.
    res.status(202).json(await requestPasswordReset(email));
  }),
);

authRouter.post(
  "/verify-reset-otp",
  otpVerifyIpLimiter,
  otpVerifyEmailLimiter,
  asyncHandler(async (req, res) => {
    const { email, code } = verifyOtpSchema.parse(req.body);
    res.json(await verifyPasswordResetOtp(email, code));
  }),
);

authRouter.post(
  "/reset-password",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { token, password } = resetPasswordSchema.parse(req.body);
    await resetPassword(token, password);
    res.clearCookie(REFRESH_COOKIE, cookieBase);
    res.status(204).end();
  }),
);

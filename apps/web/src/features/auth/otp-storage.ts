import type { OtpChallenge } from "../../lib/types";

export type OtpPurpose = "verify" | "reset";

type Stored = { email: string; resendAt: number; expiresAt: number };

const key = (purpose: OtpPurpose) => `qcm.otp.${purpose}`;

/**
 * Remembers which address a code was sent to and when the timers end, so a page refresh keeps
 * the code screen (and its countdowns) instead of sending the student back to the start.
 * Contains no secret: not the code, not a token.
 */
export function rememberChallenge(purpose: OtpPurpose, challenge: OtpChallenge) {
  const now = Date.now();
  const value: Stored = {
    email: challenge.email,
    resendAt: now + challenge.resendAfterSeconds * 1000,
    expiresAt: now + challenge.expiresInSeconds * 1000,
  };
  try {
    sessionStorage.setItem(key(purpose), JSON.stringify(value));
  } catch {
    /* storage unavailable: the screen still works for this visit */
  }
}

export function recallChallenge(purpose: OtpPurpose): Stored | null {
  try {
    const raw = sessionStorage.getItem(key(purpose));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored>;
    if (typeof parsed.email !== "string" || typeof parsed.resendAt !== "number" || typeof parsed.expiresAt !== "number") {
      return null;
    }
    return { email: parsed.email, resendAt: parsed.resendAt, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function forgetChallenge(purpose: OtpPurpose) {
  try {
    sessionStorage.removeItem(key(purpose));
  } catch {
    /* ignore */
  }
}

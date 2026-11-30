import { env } from "../config/env.js";
import type { LocaleCode } from "./i18n.js";
import type { Mail } from "./mailer.js";
import type { OtpPurposeName } from "./otp.js";

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Copy = {
  verifySubject: string;
  verifyIntro: string;
  resetSubject: string;
  resetIntro: string;
  expires: (minutes: number) => string;
  ignore: string;
  hello: (name: string) => string;
  existsSubject: string;
  existsBody: string;
  changedSubject: string;
  changedBody: string;
};

const COPY: Record<LocaleCode, Copy> = {
  fr: {
    verifySubject: "Votre code de vérification",
    verifyIntro: "Voici votre code pour vérifier votre adresse e-mail :",
    resetSubject: "Votre code de réinitialisation du mot de passe",
    resetIntro: "Voici votre code pour réinitialiser votre mot de passe :",
    expires: (m) => `Ce code expire dans ${m} minute${m > 1 ? "s" : ""}. Ne le partagez avec personne.`,
    ignore: "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : rien ne sera modifié.",
    hello: (name) => `Bonjour ${name},`,
    existsSubject: "Vous avez déjà un compte",
    existsBody:
      "Quelqu'un a essayé de créer un compte avec cette adresse e-mail, mais un compte existe déjà. Connectez-vous, ou utilisez « Mot de passe oublié » si besoin. Si ce n'était pas vous, ignorez ce message.",
    changedSubject: "Votre mot de passe a été modifié",
    changedBody:
      "Le mot de passe de votre compte vient d'être modifié et toutes vos sessions ont été fermées. Si ce n'était pas vous, réinitialisez-le immédiatement avec « Mot de passe oublié ».",
  },
  en: {
    verifySubject: "Your verification code",
    verifyIntro: "Here is your code to verify your email address:",
    resetSubject: "Your password reset code",
    resetIntro: "Here is your code to reset your password:",
    expires: (m) => `This code expires in ${m} minute${m > 1 ? "s" : ""}. Never share it with anyone.`,
    ignore: "If you did not request this, you can ignore this message: nothing will change.",
    hello: (name) => `Hello ${name},`,
    existsSubject: "You already have an account",
    existsBody:
      "Someone tried to create an account with this email address, but an account already exists. Log in, or use “Forgot password” if needed. If this was not you, ignore this message.",
    changedSubject: "Your password was changed",
    changedBody:
      "The password of your account was just changed and all your sessions were signed out. If this was not you, reset it right away with “Forgot password”.",
  },
};

/** `before` paragraphs, then the highlighted code (if any), then `after` paragraphs. */
function layout(appName: string, before: string[], after: string[], code?: string) {
  const text = [...before, ...(code ? [code] : []), ...after].join("\n\n");
  const p = (line: string) => `<p style="margin:0 0 12px">${escapeHtml(line)}</p>`;
  const codeHtml = code
    ? `<p style="margin:16px 0;font-size:32px;letter-spacing:8px;font-weight:700;font-family:monospace">${escapeHtml(code)}</p>`
    : "";
  const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111"><h2 style="margin:0 0 16px">${escapeHtml(appName)}</h2>${before.map(p).join("")}${codeHtml}${after.map(p).join("")}</div>`;
  return { text, html };
}

export function otpEmail(input: {
  to: string;
  name: string;
  locale: LocaleCode;
  purpose: OtpPurposeName;
  code: string;
  ttlMinutes: number;
}): Mail {
  const c = COPY[input.locale];
  const verify = input.purpose === "EMAIL_VERIFICATION";
  const { text, html } = layout(
    env.APP_NAME,
    [c.hello(input.name), verify ? c.verifyIntro : c.resetIntro],
    [c.expires(input.ttlMinutes), c.ignore],
    input.code,
  );
  return {
    to: input.to,
    subject: `${verify ? c.verifySubject : c.resetSubject} – ${env.APP_NAME}`,
    text,
    html,
  };
}

export function accountExistsEmail(input: { to: string; name: string; locale: LocaleCode }): Mail {
  const c = COPY[input.locale];
  const { text, html } = layout(env.APP_NAME, [c.hello(input.name), c.existsBody], []);
  return { to: input.to, subject: `${c.existsSubject} – ${env.APP_NAME}`, text, html };
}

export function passwordChangedEmail(input: { to: string; name: string; locale: LocaleCode }): Mail {
  const c = COPY[input.locale];
  const { text, html } = layout(env.APP_NAME, [c.hello(input.name), c.changedBody], []);
  return { to: input.to, subject: `${c.changedSubject} – ${env.APP_NAME}`, text, html };
}

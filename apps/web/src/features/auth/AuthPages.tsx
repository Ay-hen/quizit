import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError, api, describeError } from "../../lib/api";
import type { OtpChallenge } from "../../lib/types";
import { useT } from "../../lib/i18n";
import { Button, Field, Input, Notice } from "../../components/ui";
import { Logo } from "../../components/layout/Logo";
import { useAuth } from "./AuthProvider";
import { CodeForm } from "./CodeForm";
import { forgetChallenge, recallChallenge, rememberChallenge } from "./otp-storage";

function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="px-5 py-5 sm:px-8">
        <Logo />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pb-16 pt-6 sm:items-center sm:pt-0">
        <div className="w-full max-w-sm">
          <h1 className="text-2xl font-extrabold">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

function useSchemas() {
  const t = useT();
  const email = z.string().trim().min(1, t("Enter your email")).email(t("Enter a valid email address"));
  const password = z
    .string()
    .min(8, t("Use at least 8 characters"))
    .refine((v) => new TextEncoder().encode(v).length <= 72, t("Password is too long"));
  return { email, password };
}

function DemoButton() {
  const { demo } = useAuth();
  const t = useT();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-6 border-t border-line pt-6">
      <Button
        variant="secondary"
        className="w-full"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await demo();
            navigate("/app", { replace: true });
          } catch (err) {
            setError(describeError(err, t));
            setBusy(false);
          }
        }}
      >
        {t("Try the demo account")}
      </Button>
      <p className="mt-2 text-center text-xs text-muted">
        {t("A temporary account, read-only profile, deleted after 24 hours.")}
      </p>
      {error && <p role="alert" className="mt-2 text-center text-sm text-danger">{error}</p>}
    </div>
  );
}

export function LoginPage() {
  const t = useT();
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { email, password } = useSchemas();
  const schema = z.object({ email, password: z.string().min(1, t("Enter your password")) });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });
  const [error, setError] = useState<string | null>(null);
  const state = location.state as { from?: string; passwordReset?: boolean } | null;
  const from = state?.from ?? "/app";

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await login(values.email, values.password);
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") {
        // The password was right but the address was never confirmed: a new code was just sent.
        const d = err.details as Partial<OtpChallenge> | undefined;
        rememberChallenge("verify", {
          email: d?.email ?? values.email,
          expiresInSeconds: d?.expiresInSeconds ?? 300,
          resendAfterSeconds: d?.resendAfterSeconds ?? 60,
        });
        navigate("/verify-email", { replace: true });
        return;
      }
      setError(
        (err as { status?: number }).status === 401
          ? t("Incorrect email or password.")
          : describeError(err, t),
      );
    }
  });

  return (
    <AuthLayout title={t("Welcome back")} subtitle={t("Log in to continue your preparation.")}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {state?.passwordReset && !error && (
          <Notice tone="success">{t("Password updated. Log in with your new password.")}</Notice>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        <Field label={t("Email")} error={form.formState.errors.email?.message}>
          {(p) => <Input type="email" autoComplete="email" autoFocus {...p} {...form.register("email")} />}
        </Field>
        <Field label={t("Password")} error={form.formState.errors.password?.message}>
          {(p) => <Input type="password" autoComplete="current-password" {...p} {...form.register("password")} />}
        </Field>
        <div className="text-right">
          <Link to="/forgot-password" className="text-sm font-semibold text-accent hover:underline">
            {t("Forgot your password?")}
          </Link>
        </div>
        <Button type="submit" className="w-full" size="lg" loading={form.formState.isSubmitting}>
          {t("Log in")}
        </Button>
      </form>
      <DemoButton />
      <p className="mt-6 text-center text-sm text-muted">
        {t("New here?")}{" "}
        <Link to="/register" className="font-semibold text-accent hover:underline">
          {t("Create an account")}
        </Link>
      </p>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const t = useT();
  const { register: signUp } = useAuth();
  const navigate = useNavigate();
  const { email, password } = useSchemas();
  const schema = z.object({
    name: z.string().trim().min(2, t("Enter your name (2 characters minimum)")).max(80),
    email,
    password,
  });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "", email: "", password: "" } });
  const [error, setError] = useState<string | null>(null);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      // No session yet: the account is activated once the emailed code is entered.
      rememberChallenge("verify", await signUp(values));
      navigate("/verify-email", { replace: true });
    } catch (err) {
      setError(describeError(err, t));
    }
  });

  return (
    <AuthLayout title={t("Create your account")} subtitle={t("Free to start. Your progress is saved from the first question.")}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        <Field label={t("Full name")} error={form.formState.errors.name?.message}>
          {(p) => <Input autoComplete="name" autoFocus {...p} {...form.register("name")} />}
        </Field>
        <Field label={t("Email")} error={form.formState.errors.email?.message}>
          {(p) => <Input type="email" autoComplete="email" {...p} {...form.register("email")} />}
        </Field>
        <Field label={t("Password")} hint={t("At least 8 characters.")} error={form.formState.errors.password?.message}>
          {(p) => <Input type="password" autoComplete="new-password" {...p} {...form.register("password")} />}
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={form.formState.isSubmitting}>
          {t("Create account")}
        </Button>
      </form>
      <DemoButton />
      <p className="mt-6 text-center text-sm text-muted">
        {t("Already registered?")}{" "}
        <Link to="/login" className="font-semibold text-accent hover:underline">
          {t("Log in")}
        </Link>
      </p>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const t = useT();
  const { verifyEmail } = useAuth();
  const navigate = useNavigate();
  const pending = recallChallenge("verify");
  if (!pending) return <Navigate to="/login" replace />;

  return (
    <AuthLayout title={t("Verify your email")} subtitle={t("Enter the code we sent you to activate your account.")}>
      <CodeForm
        email={pending.email}
        initialResendAt={pending.resendAt}
        initialExpiresAt={pending.expiresAt}
        submitLabel={t("Verify and continue")}
        onVerify={async (code) => {
          await verifyEmail(pending.email, code);
          forgetChallenge("verify");
          navigate("/app", { replace: true });
        }}
        onResend={async () => {
          const challenge = await api<OtpChallenge>("/auth/resend-verification", {
            method: "POST",
            body: { email: pending.email },
            auth: false,
          });
          rememberChallenge("verify", challenge);
          return challenge;
        }}
      />
      <p className="mt-6 text-center text-sm">
        <Link to="/register" className="font-semibold text-accent hover:underline" onClick={() => forgetChallenge("verify")}>
          {t("Use a different email")}
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const t = useT();
  const navigate = useNavigate();
  const { email } = useSchemas();
  const schema = z.object({ email });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { email: "" } });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(false);

  const onSubmit = form.handleSubmit(async ({ email: value }) => {
    setError(null);
    // 1. Show the message first. It is the same wording whether or not the email is registered,
    //    so the page never reveals which emails have an account.
    setNotice(true);
    // 2. Then send the email to the backend, which checks it and sends the code if it is registered.
    //    The message stays visible for a moment so it can be read before the next screen.
    const minimumDisplay = new Promise<void>((resolve) => setTimeout(resolve, 1500));
    try {
      const [challenge] = await Promise.all([
        api<OtpChallenge>("/auth/forgot-password", { method: "POST", body: { email: value }, auth: false }),
        minimumDisplay,
      ]);
      rememberChallenge("reset", challenge);
      navigate("/forgot-password/verify");
    } catch (err) {
      setNotice(false);
      setError(describeError(err, t));
    }
  });

  return (
    <AuthLayout title={t("Reset your password")} subtitle={t("Enter your email and we will send you a 6-digit code.")}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        {notice && (
          <Notice tone="info">
            <span role="status">{t("If this email is registered, we are sending a verification code to it.")}</span>
          </Notice>
        )}
        <Field label={t("Email")} error={form.formState.errors.email?.message}>
          {(p) => <Input type="email" autoComplete="email" autoFocus {...p} {...form.register("email")} />}
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={form.formState.isSubmitting}>
          {t("Send code")}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link to="/login" className="font-semibold text-accent hover:underline">
          {t("Back to log in")}
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ResetCodePage() {
  const t = useT();
  const navigate = useNavigate();
  const pending = recallChallenge("reset");
  if (!pending) return <Navigate to="/forgot-password" replace />;

  return (
    <AuthLayout title={t("Enter your code")} subtitle={t("Enter the code we emailed you to choose a new password.")}>
      <CodeForm
        email={pending.email}
        initialResendAt={pending.resendAt}
        initialExpiresAt={pending.expiresAt}
        submitLabel={t("Verify code")}
        onVerify={async (code) => {
          const grant = await api<{ resetToken: string; expiresInSeconds: number }>("/auth/verify-reset-otp", {
            method: "POST",
            body: { email: pending.email, code },
            auth: false,
          });
          forgetChallenge("reset");
          // The reset token travels in router state only: never in the URL, history or storage.
          navigate("/reset-password", { replace: true, state: { resetToken: grant.resetToken } });
        }}
        onResend={async () => {
          const challenge = await api<OtpChallenge>("/auth/forgot-password", {
            method: "POST",
            body: { email: pending.email },
            auth: false,
          });
          rememberChallenge("reset", challenge);
          return challenge;
        }}
      />
      <p className="mt-6 text-center text-sm">
        <Link to="/forgot-password" className="font-semibold text-accent hover:underline" onClick={() => forgetChallenge("reset")}>
          {t("Use a different email")}
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const token = (location.state as { resetToken?: string } | null)?.resetToken ?? "";
  const { password } = useSchemas();
  const schema = z
    .object({ password, confirm: z.string() })
    .refine((v) => v.password === v.confirm, { path: ["confirm"], message: t("Passwords do not match") });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { password: "", confirm: "" } });
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!done) return;
    const handle = setTimeout(() => navigate("/login", { replace: true, state: { passwordReset: true } }), 2500);
    return () => clearTimeout(handle);
  }, [done, navigate]);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await api("/auth/reset-password", { method: "POST", body: { token, password: values.password }, auth: false });
      setDone(true);
    } catch (err) {
      setError(describeError(err, t));
    }
  });

  return (
    <AuthLayout title={t("Choose a new password")}>
      {!token ? (
        <Notice tone="danger">
          {t("This page can only be opened after entering your code.")}{" "}
          <Link to="/forgot-password" className="font-semibold underline">{t("Start again")}</Link>
        </Notice>
      ) : done ? (
        <div className="space-y-4">
          <Notice tone="success">{t("Password updated. You were signed out everywhere. Redirecting to log in…")}</Notice>
          <Link to="/login" replace state={{ passwordReset: true }} className="block text-center text-sm font-semibold text-accent hover:underline">
            {t("Log in with your new password")}
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {error && (
            <Notice tone="danger">
              {error}{" "}
              <Link to="/forgot-password" className="font-semibold underline">{t("Start again")}</Link>
            </Notice>
          )}
          <Field label={t("New password")} hint={t("At least 8 characters.")} error={form.formState.errors.password?.message}>
            {(p) => <Input type="password" autoComplete="new-password" autoFocus {...p} {...form.register("password")} />}
          </Field>
          <Field label={t("Confirm password")} error={form.formState.errors.confirm?.message}>
            {(p) => <Input type="password" autoComplete="new-password" {...p} {...form.register("confirm")} />}
          </Field>
          <Button type="submit" className="w-full" size="lg" loading={form.formState.isSubmitting}>
            {t("Update password")}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

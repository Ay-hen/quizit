import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { LogOut } from "lucide-react";
import { Button, Card, Field, Input, Notice, PageHeader, Select, useToast } from "../../components/ui";
import { ApiError, describeError, patch } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import type { User } from "../../lib/types";
import { formatDate } from "../../lib/utils";
import { useAuth } from "../auth/AuthProvider";

export function Settings() {
  const { user, setUser, logout } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const readOnly = Boolean(user?.isDemo);

  const schema = z.object({
    name: z.string().trim().min(2, t("Enter your name (2 characters minimum)")).max(80, t("80 characters maximum")),
    avatarUrl: z.string().trim().max(500).refine((v) => v === "" || /^https:\/\//i.test(v), t("The avatar must be an https:// link")),
    preferredLocale: z.enum(["fr", "en"]),
    theme: z.enum(["LIGHT", "DARK", "SYSTEM"]),
    dailyGoal: z.number({ invalid_type_error: t("Enter a number") }).int(t("Enter a whole number")).min(1, t("At least 1")).max(500, t("500 maximum")),
  });
  type Values = z.infer<typeof schema>;

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: user ? { name: user.name, avatarUrl: user.avatarUrl ?? "", preferredLocale: user.preferredLocale, theme: user.theme, dailyGoal: user.dailyGoal } : undefined,
  });
  if (!user) return null;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const res = await patch<{ user: User }>("/users/me", { ...v, avatarUrl: v.avatarUrl === "" ? null : v.avatarUrl });
      setUser(res.user);
      setLocale(res.user.preferredLocale);
      form.reset({ ...v });
      toast("success", t("Settings saved"));
    } catch (err) {
      setError(err instanceof ApiError && err.code === "DEMO_READ_ONLY" ? t("The demo account is read-only. Create an account to change settings.") : describeError(err, t));
    }
  });

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={t("Settings")} />
      {readOnly && <div className="mb-6"><Notice tone="warn">{t("You are using the demo account. Your profile cannot be modified.")}</Notice></div>}

      <form onSubmit={onSubmit} noValidate>
        <Card className="space-y-5 p-6">
          {error && <Notice tone="danger">{error}</Notice>}
          <h2 className="font-bold">{t("Profile")}</h2>
          <Field label={t("Name")} error={form.formState.errors.name?.message}>{(p) => <Input disabled={readOnly} autoComplete="name" {...p} {...form.register("name")} />}</Field>
          <Field label={t("Avatar URL")} hint={t("Optional. A link to an image, starting with https://")} error={form.formState.errors.avatarUrl?.message}>{(p) => <Input disabled={readOnly} inputMode="url" placeholder="https://" {...p} {...form.register("avatarUrl")} />}</Field>
          <Field label={t("Email")} hint={t("The email cannot be changed.")}>{(p) => <Input {...p} value={user.email} readOnly disabled />}</Field>

          <h2 className="pt-2 font-bold">{t("Preferences")}</h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t("Language")}>
              {(p) => <Select disabled={readOnly} {...p} {...form.register("preferredLocale")}><option value="fr">Français</option><option value="en">English</option></Select>}
            </Field>
            <Field label={t("Theme")}>
              {(p) => <Select disabled={readOnly} {...p} {...form.register("theme")}><option value="SYSTEM">{t("Same as my device")}</option><option value="LIGHT">{t("Light")}</option><option value="DARK">{t("Dark")}</option></Select>}
            </Field>
          </div>
          <Field label={t("Daily learning goal")} hint={t("Graded answers per day. Used for your daily goal and streak.")} error={form.formState.errors.dailyGoal?.message}>
            {(p) => <Input type="number" inputMode="numeric" min={1} max={500} disabled={readOnly} className="sm:max-w-40" {...p} {...form.register("dailyGoal", { valueAsNumber: true })} />}
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={form.formState.isSubmitting} disabled={readOnly || !form.formState.isDirty}>{t("Save changes")}</Button>
          </div>
        </Card>
      </form>

      <Card className="mt-6 flex flex-wrap items-center justify-between gap-4 p-6">
        <div>
          <h2 className="font-bold">{t("Session")}</h2>
          <p className="text-sm text-muted">{t("Member since {d}", { d: formatDate(user.createdAt, locale) })}</p>
        </div>
        <Button variant="secondary" onClick={() => void logout().then(() => navigate("/"))}><LogOut className="h-4 w-4" aria-hidden />{t("Log out")}</Button>
      </Card>
    </div>
  );
}

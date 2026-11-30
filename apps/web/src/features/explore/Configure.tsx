import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, Sparkles } from "lucide-react";
import { Badge, Card, ErrorState, Field, Input, Notice, PageSkeleton, Segmented, Select, Switch, Button } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { CategoryDetail, CorrectionMode, Difficulty, Mode, PublicStats } from "../../lib/types";
import { cn } from "../../lib/utils";
import { useStartAttempt } from "../exam/useStartAttempt";
import { useAuth } from "../auth/AuthProvider";

const DEFAULT_COUNT = 10;

type FormValues = {
  mode: Mode;
  correctionMode: CorrectionMode;
  questionCount: number;
  difficulty: "any" | Difficulty;
  locale: "fr" | "en";
  timed: boolean;
  timeLimitMinutes: number;
  randomOrder: boolean;
};

export function Configure() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const examSlug = params.get("exam") ?? undefined;
  const category = params.get("category") ?? undefined;
  const subcategory = params.get("subcategory") ?? undefined;
  const adaptive = params.get("strategy") === "adaptive";
  const presetDifficulty = params.get("difficulty");

  const cat = useApiQuery<CategoryDetail>(`/categories/${category}`, { locale }, { enabled: Boolean(category) });
  const stats = useApiQuery<PublicStats>("/stats/public", undefined, { enabled: !category });
  const start = useStartAttempt();

  const exam = examSlug ? cat.data?.exams.find((e) => e.slug === examSlug) : undefined;
  const sub = subcategory ? cat.data?.subcategories.find((s) => s.slug === subcategory) : undefined;

  const schema = z
    .object({
      mode: z.enum(["PRACTICE", "EXAM"]),
      correctionMode: z.enum(["IMMEDIATE", "AFTER_SUBMISSION"]),
      questionCount: z.number({ invalid_type_error: t("Enter a number of questions") }).int(t("Enter a whole number")).min(1, t("At least 1 question")).max(200, t("200 questions maximum")),
      difficulty: z.enum(["any", "easy", "medium", "hard"]),
      locale: z.enum(["fr", "en"]),
      timed: z.boolean(),
      timeLimitMinutes: z.number({ invalid_type_error: t("Enter a number of minutes") }),
      randomOrder: z.boolean(),
    })
    .superRefine((v, ctx) => {
      if (v.timed && (!Number.isInteger(v.timeLimitMinutes) || v.timeLimitMinutes < 1 || v.timeLimitMinutes > 300)) {
        ctx.addIssue({ code: "custom", path: ["timeLimitMinutes"], message: t("Between 1 and 300 minutes") });
      }
    });

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      mode: "PRACTICE",
      correctionMode: "IMMEDIATE",
      questionCount: DEFAULT_COUNT,
      difficulty: presetDifficulty === "easy" || presetDifficulty === "medium" || presetDifficulty === "hard" ? presetDifficulty : "any",
      locale: user?.preferredLocale ?? locale,
      timed: false,
      timeLimitMinutes: 15,
      randomOrder: true,
    },
  });
  const { control, register, watch, setValue, formState } = form;
  const mode = watch("mode");
  const timed = watch("timed");
  const difficulty = watch("difficulty");
  const count = watch("questionCount");

  // The template decides the default size once it is known.
  useEffect(() => {
    if (exam) setValue("questionCount", exam.questionCount);
  }, [exam, setValue]);

  const pickMode = (m: Mode) => {
    setValue("mode", m);
    setValue("correctionMode", m === "EXAM" ? "AFTER_SUBMISSION" : "IMMEDIATE");
    setValue("timed", m === "EXAM");
    if (m === "EXAM") setValue("timeLimitMinutes", Math.max(1, Number.isFinite(count) ? count : DEFAULT_COUNT));
  };

  // How many questions can this selection draw from?
  let available: number | null = null;
  if (adaptive || !category) available = category ? (cat.data?.questionCount ?? null) : (stats.data?.questions ?? null);
  else if (cat.data) {
    const source = sub ?? cat.data;
    const diff = exam?.difficulty ?? (difficulty === "any" ? null : difficulty);
    available = exam ? exam.availableQuestions : diff ? source.difficulty[diff] : (sub ? sub.questionCount : cat.data.questionCount);
  }

  if (category && cat.isLoading) return <PageSkeleton rows={2} />;
  if (category && cat.error) return <ErrorState message={describeError(cat.error, t)} onRetry={() => void cat.refetch()} />;
  if (examSlug && cat.data && !exam) return <ErrorState message={t("We could not find this exam template.")} />;

  const title = adaptive
    ? t("Adaptive session")
    : exam?.title ?? (sub ? `${cat.data?.name} · ${sub.name}` : cat.data?.name ?? t("Daily challenge"));
  const back = category ? `/app/exams/${category}` : "/app/practice";

  const onSubmit = form.handleSubmit((v) => {
    const common = {
      mode: v.mode,
      correctionMode: v.correctionMode,
      randomOrder: v.randomOrder,
      timeLimitMinutes: v.timed ? v.timeLimitMinutes : undefined,
      locale: v.locale,
    };
    if (adaptive) {
      start.mutate({ kind: "adaptive", category, subcategory, questionCount: v.questionCount, ...common });
    } else {
      start.mutate({
        kind: "standard",
        ...(examSlug ? { examSlug } : { category, subcategory }),
        difficulty: v.difficulty === "any" ? undefined : v.difficulty,
        questionCount: v.questionCount,
        ...common,
      });
    }
  });

  const modeCard = (m: Mode, heading: string, text: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === m}
      onClick={() => pickMode(m)}
      className={cn("rounded-lg border p-4 text-left transition-colors", mode === m ? "border-accent bg-accent-soft" : "border-line hover:border-muted/60")}
    >
      <p className="font-bold">{heading}</p>
      <p className="mt-1 text-sm text-muted">{text}</p>
    </button>
  );

  return (
    <div className="mx-auto max-w-3xl">
      <Link to={back} className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden />{t("Back")}
      </Link>
      <h1 className="text-2xl font-extrabold">{title}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
        {adaptive && <Badge tone="accent"><Sparkles className="h-3 w-3" aria-hidden />{t("Chosen by the learning engine")}</Badge>}
        {available !== null && <span>{t("{n} questions available", { n: available })}</span>}
      </div>
      {adaptive && (
        <p className="mt-3 max-w-xl text-sm text-muted">
          {t("Questions are ranked by weakness, revision timing, novelty and exam relevance. The order is fixed by the engine; only the answer options can be shuffled.")}
        </p>
      )}

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-8">
        <fieldset>
          <legend className="mb-3 text-sm font-bold">{t("Mode")}</legend>
          <div role="radiogroup" aria-label={t("Mode")} className="grid gap-3 sm:grid-cols-2">
            {modeCard("PRACTICE", t("Practice"), t("Learn as you go: correction and explanation right after each answer. Answers are locked once checked."))}
            {modeCard("EXAM", t("Examination"), t("Simulate the real thing: change answers freely, see the correction only after you submit."))}
          </div>
        </fieldset>

        <Card className="space-y-5 p-5">
          <Controller
            control={control}
            name="correctionMode"
            render={({ field }) => (
              <div>
                <p className="mb-2 text-sm font-semibold">{t("Correction")}</p>
                <Segmented
                  label={t("Correction")}
                  value={field.value}
                  onChange={field.onChange}
                  options={[{ value: "IMMEDIATE", label: t("After each answer") }, { value: "AFTER_SUBMISSION", label: t("After submission") }]}
                />
              </div>
            )}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t("Number of questions")} error={formState.errors.questionCount?.message} hint={available !== null && count > available ? t("Only {n} are available: you will get those.", { n: available }) : t("1 to 200")}>
              {(p) => <Input type="number" inputMode="numeric" min={1} max={200} {...p} {...register("questionCount", { valueAsNumber: true })} />}
            </Field>
            <Field label={t("Language of the questions")}>
              {(p) => (
                <Select {...p} {...register("locale")}>
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                </Select>
              )}
            </Field>
            {!adaptive && (
              <Field label={t("Difficulty")} hint={exam?.difficulty ? t("This template is fixed to {d}.", { d: exam.difficulty }) : undefined}>
                {(p) => (
                  <Select {...p} {...register("difficulty")} disabled={Boolean(exam?.difficulty)}>
                    <option value="any">{t("All levels")}</option>
                    <option value="easy">{t("Easy")}</option>
                    <option value="medium">{t("Medium")}</option>
                    <option value="hard">{t("Hard")}</option>
                  </Select>
                )}
              </Field>
            )}
          </div>

          <Controller control={control} name="timed" render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label={t("Time limit")} description={t("The server enforces the limit: when it runs out, your exam is submitted.")} />} />
          {timed && (
            <Field label={t("Minutes")} error={formState.errors.timeLimitMinutes?.message}>
              {(p) => <Input type="number" inputMode="numeric" min={1} max={300} className="sm:max-w-40" {...p} {...register("timeLimitMinutes", { valueAsNumber: true })} />}
            </Field>
          )}
          <Controller
            control={control}
            name="randomOrder"
            render={({ field }) => (
              <Switch
                checked={field.value}
                onChange={field.onChange}
                label={adaptive ? t("Shuffle answer options") : t("Shuffle questions and options")}
                description={adaptive ? t("Question order always follows the engine.") : t("Off: questions by code, options in their original order.")}
              />
            )}
          />
        </Card>

        {start.isError && <Notice tone="danger">{describeError(start.error, t)}</Notice>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button type="submit" size="lg" loading={start.isPending} disabled={available === 0}>
            {mode === "EXAM" ? t("Start examination") : t("Start practice")}
          </Button>
        </div>
      </form>
    </div>
  );
}

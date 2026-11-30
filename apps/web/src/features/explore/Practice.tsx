import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarCheck, PlayCircle, Sparkles, Target } from "lucide-react";
import { Button, ButtonLink, Card, ErrorState, Field, PageHeader, Select, Skeleton } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { CategoryDetail, CategorySummary, Overview } from "../../lib/types";
import { useStartAttempt } from "../exam/useStartAttempt";

export function Practice() {
  const t = useT();
  const locale = useLocale();
  const start = useStartAttempt();
  const overview = useApiQuery<Overview>("/progress");
  const categories = useApiQuery<{ items: CategorySummary[] }>("/categories", { locale });
  const [category, setCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const detail = useApiQuery<CategoryDetail>(`/categories/${category}`, { locale }, { enabled: Boolean(category) });
  const running = overview.data?.continueLearning;
  const busy = start.isPending;

  const adaptiveSizes = [10, 25, 50];

  return (
    <div>
      <PageHeader title={t("Practice")} description={t("Start a session in one click, or choose exactly what to work on.")} />

      {running && (
        <Card className="mb-6 flex flex-wrap items-center justify-between gap-4 border-accent/40 bg-accent-soft p-5">
          <div>
            <p className="font-bold">{t("You have an exam in progress")}</p>
            <p className="text-sm text-muted">{t("{a} of {n} questions answered.", { a: running.answeredCount, n: running.totalQuestions })}</p>
          </div>
          <ButtonLink to={`/exam/${running.attemptId}`}><PlayCircle className="h-4 w-4" aria-hidden />{t("Resume")}</ButtonLink>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center gap-2 font-bold"><Sparkles className="h-4 w-4 text-accent" aria-hidden />{t("Adaptive session")}</div>
          <p className="mt-1 text-sm text-muted">{t("The engine picks questions from your weak topics, topics due for revision and new material.")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {adaptiveSizes.map((n) => (
              <Button key={n} variant="primary" disabled={busy} onClick={() => start.mutate({ kind: "adaptive", questionCount: n, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true })}>
                {t("{n} questions", { n })}
              </Button>
            ))}
            <ButtonLink variant="ghost" to="/app/exams/configure?strategy=adaptive">{t("Customize")}</ButtonLink>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-2 font-bold"><CalendarCheck className="h-4 w-4 text-accent" aria-hidden />{t("Daily challenge")}</div>
          <p className="mt-1 text-sm text-muted">{t("10 questions from the whole bank, unseen ones first.")}</p>
          <div className="mt-4">
            <Button loading={busy} onClick={() => start.mutate({ kind: "standard", questionCount: 10, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true })}>{t("Start challenge")}</Button>
          </div>
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <div className="flex items-center gap-2 font-bold"><Target className="h-4 w-4 text-accent" aria-hidden />{t("Practice a topic")}</div>
        {categories.isLoading ? <Skeleton className="mt-4 h-10" /> : categories.error ? (
          <div className="mt-4"><ErrorState message={describeError(categories.error, t)} onRetry={() => void categories.refetch()} /></div>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label={t("Category")}>
              {(p) => (
                <Select {...p} value={category} onChange={(e) => { setCategory(e.target.value); setSubcategory(""); }}>
                  <option value="">{t("Choose a category")}</option>
                  {categories.data?.items.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t("Subcategory")}>
              {(p) => (
                <Select {...p} value={subcategory} disabled={!category || detail.isLoading} onChange={(e) => setSubcategory(e.target.value)}>
                  <option value="">{t("Whole category")}</option>
                  {detail.data?.subcategories.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
                </Select>
              )}
            </Field>
            <ButtonLink to={`/app/exams/configure?category=${category}${subcategory ? `&subcategory=${subcategory}` : ""}`} className={!category ? "pointer-events-none opacity-50" : ""} aria-disabled={!category} tabIndex={category ? 0 : -1}>
              {t("Continue")}
            </ButtonLink>
          </div>
        )}
        <p className="mt-4 text-sm text-muted">
          {t("Looking for a full exam?")} <Link to="/app/exams" className="font-semibold text-accent hover:underline">{t("Browse exam templates")}</Link>
        </p>
      </Card>
    </div>
  );
}

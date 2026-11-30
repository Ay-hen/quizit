import { useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Search, Sparkles } from "lucide-react";
import { CategoryIcon } from "../../components/CategoryIcon";
import { Badge, ButtonLink, Card, DifficultyBadge, EmptyState, ErrorState, Input, PageHeader, PageSkeleton, ProgressBar, SectionTitle, Segmented } from "../../components/ui";
import { ApiError, describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { CategoryDetail, Difficulty } from "../../lib/types";

export function CategoryPage() {
  const { slug = "" } = useParams();
  const t = useT();
  const locale = useLocale();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const difficulty = (params.get("difficulty") ?? "all") as "all" | Difficulty;
  const { data, error, isLoading, refetch } = useApiQuery<CategoryDetail>(`/categories/${slug}`, { locale });

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const needle = q.trim().toLowerCase();
  const exams = useMemo(
    () => (data?.exams ?? []).filter((e) => (!needle || e.title.toLowerCase().includes(needle)) && (difficulty === "all" || e.difficulty === null || e.difficulty === difficulty)),
    [data, needle, difficulty],
  );
  const subs = useMemo(
    () => (data?.subcategories ?? []).filter((s) => (!needle || s.name.toLowerCase().includes(needle)) && (difficulty === "all" || s.difficulty[difficulty] > 0)),
    [data, needle, difficulty],
  );

  if (isLoading) return <PageSkeleton rows={2} />;
  if (error || !data) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div>
        <ErrorState message={notFound ? t("We could not find this category.") : describeError(error, t)} onRetry={notFound ? undefined : () => void refetch()} />
        <p className="mt-4 text-center"><Link to="/app/exams" className="text-sm font-semibold text-accent">{t("Back to all categories")}</Link></p>
      </div>
    );
  }

  const diffQuery = difficulty !== "all" ? `&difficulty=${difficulty}` : "";

  return (
    <div>
      <Link to="/app/exams" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden />{t("All categories")}
      </Link>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-accent-soft text-accent"><CategoryIcon name={data.icon} className="h-5 w-5" /></span>
            {data.name}
          </span>
        }
        description={data.description}
        actions={
          <>
            <ButtonLink variant="secondary" to={`/app/exams/configure?strategy=adaptive&category=${data.slug}`}><Sparkles className="h-4 w-4" aria-hidden />{t("Adaptive session")}</ButtonLink>
            <ButtonLink to={`/app/exams/configure?category=${data.slug}${diffQuery}`}>{t("Practice this category")}</ButtonLink>
          </>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <label className="relative block w-full sm:max-w-sm">
          <span className="sr-only">{t("Search in this category")}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={q} onChange={(e) => update("q", e.target.value)} placeholder={t("Search exams and subcategories")} className="pl-9" />
        </label>
        <Segmented label={t("Difficulty")} value={difficulty} onChange={(v) => update("difficulty", v)} options={[{ value: "all", label: t("All levels") }, { value: "easy", label: t("Easy") }, { value: "medium", label: t("Medium") }, { value: "hard", label: t("Hard") }]} />
      </div>

      <section className="mb-10">
        <SectionTitle title={t("Exam templates")} hint={t("Fixed-size exams drawn from this category.")} />
        {data.exams.length === 0 ? (
          <EmptyState title={t("No exam template yet")} description={t("You can still practice by subcategory below.")} />
        ) : exams.length === 0 ? (
          <p className="text-sm text-muted">{t("No exam matches your filters.")}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {exams.map((e) => {
              const enough = e.availableQuestions >= e.questionCount;
              return (
                <Card key={e.id} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-bold">{e.title}</h3>
                    {e.difficulty && <DifficultyBadge difficulty={e.difficulty} />}
                  </div>
                  <p className="mt-2 text-sm text-muted">
                    {t("{n} questions", { n: e.questionCount })} · {t("{n} available", { n: e.availableQuestions })}
                  </p>
                  {!enough && e.availableQuestions > 0 && <p className="mt-1 text-xs text-warn">{t("The bank has fewer questions than the template asks for.")}</p>}
                  <div className="mt-4 flex-1" />
                  {e.availableQuestions === 0 ? (
                    <Badge tone="neutral" className="self-start">{t("No questions available")}</Badge>
                  ) : (
                    <ButtonLink to={`/app/exams/configure?exam=${e.slug}&category=${data.slug}${diffQuery}`} className="self-start">{t("View and start")}</ButtonLink>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <SectionTitle title={t("Subcategories")} hint={t("Practice one topic at a time.")} />
        {subs.length === 0 ? (
          <p className="text-sm text-muted">{t("No subcategory matches your filters.")}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {subs.map((s) => {
              const count = difficulty === "all" ? s.questionCount : s.difficulty[difficulty];
              return (
                <Card key={s.id} className="flex flex-col p-4">
                  <h3 className="font-bold">{s.name}</h3>
                  <p className="mt-1 text-sm text-muted">{t("{n} questions", { n: count })}</p>
                  {s.progress && (
                    <div className="mt-3">
                      <div className="mb-1 flex justify-between text-xs text-muted"><span>{t("Questions seen")}</span><span className="tabular">{s.progress.answered}/{s.progress.total}</span></div>
                      <ProgressBar value={s.progress.percent} label={t("Progress in {name}", { name: s.name })} />
                    </div>
                  )}
                  <div className="mt-4 flex-1" />
                  {count === 0 ? <Badge className="self-start">{t("No questions available")}</Badge> : (
                    <ButtonLink variant="secondary" size="sm" to={`/app/exams/configure?category=${data.slug}&subcategory=${s.slug}${diffQuery}`} className="self-start">{t("Practice")}</ButtonLink>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { CategoryIcon } from "../../components/CategoryIcon";
import { Badge, Card, EmptyState, ErrorState, Input, PageHeader, ProgressBar, Segmented, Skeleton } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { CategorySummary, Difficulty } from "../../lib/types";

type Filter = "all" | Difficulty;

export function Explore() {
  const t = useT();
  const locale = useLocale();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const difficulty = (params.get("difficulty") ?? "all") as Filter;
  const categories = useApiQuery<{ items: CategorySummary[] }>("/categories", { locale });
  const items = categories.data?.items ?? [];

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const needle = q.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      items.filter((c) => {
        if (difficulty !== "all" && c.difficulty[difficulty] === 0) return false;
        if (!needle) return true;
        return `${c.name} ${c.description}`.toLowerCase().includes(needle);
      }),
    [items, needle, difficulty],
  );

  return (
    <div>
      <PageHeader title={t("Explore exams")} description={t("Choose a category, then a subcategory or an exam template.")} />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <label className="relative block w-full sm:max-w-sm">
          <span className="sr-only">{t("Search categories")}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={q} onChange={(e) => update("q", e.target.value)} placeholder={t("Search categories")} className="pl-9" />
        </label>
        <Segmented
          label={t("Difficulty")}
          value={difficulty}
          onChange={(v) => update("difficulty", v)}
          options={[
            { value: "all", label: t("All levels") },
            { value: "easy", label: t("Easy") },
            { value: "medium", label: t("Medium") },
            { value: "hard", label: t("Hard") },
          ]}
        />
      </div>
      {needle.length >= 2 && <SearchHint q={q} />}

      {categories.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-40" />)}</div>
      ) : categories.error ? (
        <ErrorState message={describeError(categories.error, t)} onRetry={() => void categories.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState title={t("No category matches")} description={t("Try another word or remove the difficulty filter.")} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((c) => {
            const count = difficulty === "all" ? c.questionCount : c.difficulty[difficulty];
            return (
              <Link key={c.id} to={`/app/exams/${c.slug}${difficulty !== "all" ? `?difficulty=${difficulty}` : ""}`} className="group">
                <Card className="h-full p-5 transition-colors group-hover:border-accent">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent"><CategoryIcon name={c.icon} className="h-5 w-5" /></span>
                    <div className="min-w-0">
                      <h2 className="font-bold">{c.name}</h2>
                      <p className="mt-0.5 line-clamp-2 text-sm text-muted">{c.description}</p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                    <Badge>{t("{n} questions", { n: count })}</Badge>
                    <Badge>{t("{n} subcategories", { n: c.subcategoryCount })}</Badge>
                  </div>
                  {c.progress && (
                    <div className="mt-4">
                      <div className="mb-1 flex justify-between text-xs text-muted">
                        <span>{t("Questions seen")}</span>
                        <span className="tabular">{c.progress.answered}/{c.progress.total}</span>
                      </div>
                      <ProgressBar value={c.progress.percent} label={t("Progress in {name}", { name: c.name })} />
                    </div>
                  )}
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SearchHint({ q }: { q: string }) {
  const t = useT();
  return <p className="mb-4 text-sm text-muted">{t("Showing categories matching “{q}”. Open a category to search its exams and subcategories.", { q })}</p>;
}

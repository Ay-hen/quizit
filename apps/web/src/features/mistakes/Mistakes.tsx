import { useState } from "react";
import { CheckCircle2, History, RotateCcw } from "lucide-react";
import { CategoryFilters, type FilterValue } from "../../components/Filters";
import { Button, ButtonLink, Card, DifficultyBadge, EmptyState, ErrorState, PageHeader, PageSkeleton, Pagination, Select, Switch } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { MistakeItem, Page } from "../../lib/types";
import { cn, formatDate } from "../../lib/utils";
import { useStartAttempt } from "../exam/useStartAttempt";

export function Mistakes() {
  const t = useT();
  const locale = useLocale();
  const start = useStartAttempt();
  const [filters, setFilters] = useState<FilterValue>({ category: "", subcategory: "", difficulty: "" });
  const [reveal, setReveal] = useState(false);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(10);

  const query = {
    locale,
    page,
    pageSize: 10,
    category: filters.category || undefined,
    subcategory: filters.subcategory || undefined,
    difficulty: filters.difficulty || undefined,
    reveal: reveal ? "true" : undefined,
  };
  const { data, error, isLoading, isFetching, refetch } = useApiQuery<Page<MistakeItem>>("/mistakes", query, { keepPrevious: true, staleTime: 0 });

  const change = (v: FilterValue) => {
    setFilters(v);
    setPage(1);
  };

  const retry = () =>
    start.mutate({
      kind: "mistakes",
      questionCount: count,
      correctionMode: "IMMEDIATE",
      category: filters.category || undefined,
      subcategory: filters.subcategory || undefined,
      difficulty: filters.difficulty || undefined,
    });

  return (
    <div>
      <PageHeader
        title={t("My Mistakes")}
        description={t("Every wrong answer waits here. Answer it correctly once and it leaves the notebook.")}
        actions={
          <>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <span className="sr-only sm:not-sr-only">{t("Questions")}</span>
              <Select aria-label={t("Number of questions to retry")} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-20">
                {[5, 10, 20, 50].map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </label>
            <Button variant="accent" loading={start.isPending} disabled={(data?.total ?? 0) === 0} onClick={retry}>
              <RotateCcw className="h-4 w-4" aria-hidden />{t("Retry mistakes")}
            </Button>
          </>
        }
      />

      <Card className="mb-6 space-y-4 p-4">
        <CategoryFilters value={filters} onChange={change} withDifficulty />
        <Switch checked={reveal} onChange={(v) => { setReveal(v); }} label={t("Show correct answers and explanations")} description={t("Off by default so you can test yourself first.")} />
      </Card>

      {isLoading ? <PageSkeleton rows={2} /> : error || !data ? (
        <ErrorState message={describeError(error, t)} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-6 w-6" />}
          title={filters.category || filters.difficulty ? t("No mistakes match these filters") : t("No mistakes to review")}
          description={filters.category || filters.difficulty ? t("Try removing a filter.") : t("When you answer a question wrong, it will be saved here for you to retry.")}
          action={<ButtonLink to="/app/practice">{t("Start practicing")}</ButtonLink>}
        />
      ) : (
        <div className={cn("space-y-4 transition-opacity", isFetching && "opacity-60")} aria-busy={isFetching}>
          <p className="text-sm text-muted">{t("{n} questions in your notebook", { n: data.total })}</p>
          {data.items.map((m) => (
            <Card key={m.id} className="p-5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted">{m.category.name} · {m.subcategory.name}</span>
                <DifficultyBadge difficulty={m.difficulty} />
              </div>
              <p className="mt-3 whitespace-pre-wrap font-semibold leading-snug">{m.text}</p>

              {reveal && m.reveal ? (
                <>
                  <ul className="mt-4 space-y-2">
                    {m.options.map((o) => (
                      <li key={o.id} className={cn("flex gap-3 rounded-md border px-3.5 py-2.5 text-sm", o.id === m.reveal?.correctOptionId ? "border-success/50 bg-success-soft" : "border-line")}>
                        {o.id === m.reveal?.correctOptionId && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label={t("Correct answer")} />}
                        <span className="whitespace-pre-wrap break-words">{o.text}</span>
                      </li>
                    ))}
                  </ul>
                  {m.reveal.explanation && (
                    <div className="mt-4 rounded-md bg-surface-2 px-4 py-3 text-sm">
                      <p className="mb-1 font-bold">{t("Explanation")}</p>
                      <p className="whitespace-pre-wrap leading-relaxed">{m.reveal.explanation}</p>
                    </div>
                  )}
                </>
              ) : (
                <ul className="mt-4 space-y-2">
                  {m.options.map((o) => <li key={o.id} className="rounded-md border border-line px-3.5 py-2.5 text-sm"><span className="whitespace-pre-wrap break-words">{o.text}</span></li>)}
                </ul>
              )}

              <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                <span className="flex items-center gap-1.5"><History className="h-3.5 w-3.5" aria-hidden />{t("Seen {s} times, correct {c}", { s: m.history.timesSeen, c: m.history.timesCorrect })}</span>
                {m.history.lastAnsweredAt && <span>{t("Last answered {d}", { d: formatDate(m.history.lastAnsweredAt, locale) })}</span>}
              </p>
            </Card>
          ))}
          <Pagination page={data.page} totalPages={data.totalPages} onChange={setPage} />
        </div>
      )}
    </div>
  );
}

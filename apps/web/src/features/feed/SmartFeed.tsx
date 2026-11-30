import { useState } from "react";
import { Clock3, RefreshCw, Sparkles, Star } from "lucide-react";
import { Badge, Button, Card, DifficultyBadge, EmptyState, ErrorState, Field, Notice, PageHeader, PageSkeleton, Select } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { Bucket, CategorySummary, Recommendation, Recommendations } from "../../lib/types";
import { useStartAttempt } from "../exam/useStartAttempt";

export function SmartFeed() {
  const t = useT();
  const locale = useLocale();
  const start = useStartAttempt();
  const [category, setCategory] = useState("");
  const cats = useApiQuery<{ items: CategorySummary[] }>("/categories", { locale });
  const feed = useApiQuery<Recommendations>("/progress/recommendations", { count: 12, locale, category: category || undefined }, { staleTime: 0, keepPrevious: true });

  const groups: { bucket: Bucket; title: string; hint: string }[] = [
    { bucket: "weak", title: t("Weak topics"), hint: t("Where you lose the most points.") },
    { bucket: "spaced", title: t("Due for revision"), hint: t("Topics at risk of fading from memory.") },
    { bucket: "unseen", title: t("New questions"), hint: t("Concepts you have barely met in subjects you already study.") },
    { bucket: "explore", title: t("Additional practice"), hint: t("Varied questions that complete your profile.") },
  ];

  const begin = (n: number) =>
    start.mutate({ kind: "adaptive", category: category || undefined, questionCount: n, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true });

  return (
    <div>
      <PageHeader
        title="Smart Feed"
        description={t("Questions chosen for you, each with the reason it was picked.")}
        actions={
          <Button variant="secondary" onClick={() => void feed.refetch()} loading={feed.isFetching && !feed.isLoading}>
            <RefreshCw className="h-4 w-4" aria-hidden />{t("Refresh")}
          </Button>
        }
      />

      <Card className="mb-6 flex flex-wrap items-end gap-4 p-4">
        <div className="min-w-48 flex-1 sm:max-w-xs">
          <Field label={t("Focus")}>
            {(p) => (
              <Select {...p} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{t("All categories")}</option>
                {cats.data?.items.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          {[10, 25].map((n) => (
            <Button key={n} variant={n === 10 ? "accent" : "secondary"} disabled={start.isPending} onClick={() => begin(n)}>
              <Sparkles className="h-4 w-4" aria-hidden />{t("Start {n} questions", { n })}
            </Button>
          ))}
        </div>
        <p className="w-full text-xs text-muted">{t("A session uses immediate correction. The preview below can differ slightly from the session, which is drawn when you start it.")}</p>
      </Card>

      {feed.isLoading ? (
        <PageSkeleton rows={2} />
      ) : feed.error || !feed.data ? (
        <ErrorState message={describeError(feed.error, t)} onRetry={() => void feed.refetch()} />
      ) : feed.data.items.length === 0 ? (
        <EmptyState icon={<Sparkles className="h-6 w-6" />} title={t("No recommendations available")} description={t("There are no active questions for this selection.")} />
      ) : (
        <>
          {!feed.data.personalized && (
            <div className="mb-6"><Notice>{t("You have no answer history yet, so this is a varied starter mix. It becomes personal as you practice.")}</Notice></div>
          )}
          <div className="space-y-10">
            {groups.map((g) => {
              const items = feed.data!.items.filter((i) => i.bucket === g.bucket);
              if (items.length === 0) return null;
              return (
                <section key={g.bucket} aria-labelledby={`g-${g.bucket}`}>
                  <div className="mb-3 flex items-baseline gap-3">
                    <h2 id={`g-${g.bucket}`} className="text-base font-bold">{g.title}</h2>
                    <span className="text-sm text-muted">{g.hint}</span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">{items.map((i) => <RecommendationCard key={i.question.id} item={i} />)}</div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function RecommendationCard({ item }: { item: Recommendation }) {
  const t = useT();
  const q = item.question;
  return (
    <Card className="flex flex-col p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">{q.category.name} · {q.subcategory.name}</span>
        <DifficultyBadge difficulty={q.difficulty} />
        {item.source === "past_exam" && <Badge tone="accent"><Star className="h-3 w-3" aria-hidden />{item.examYear ? t("Past exam {y}", { y: item.examYear }) : t("Past exam")}</Badge>}
      </div>
      <p className="mt-3 line-clamp-3 whitespace-pre-wrap font-semibold leading-snug">{q.text}</p>
      <div className="mt-4 flex items-start gap-2 rounded-md bg-accent-soft px-3 py-2.5 text-sm">
        <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
        <p><span className="font-bold text-accent">{t("Why this question?")}</span> {item.reason.text}</p>
      </div>
    </Card>
  );
}

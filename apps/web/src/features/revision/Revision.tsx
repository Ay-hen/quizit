import { AlarmClock, BookX, Eye, History, Sparkles } from "lucide-react";
import { Button, Card, EmptyState, ErrorState, PageHeader, PageSkeleton, SectionTitle } from "../../components/ui";
import { MasteryBar, masteryName, masteryPath, StatusBadge } from "../../components/Mastery";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { LearningProfile, MasteryItem, MasteryView, Revision as RevisionData } from "../../lib/types";
import { timeAgo } from "../../lib/utils";
import { useStartAttempt } from "../exam/useStartAttempt";

export function Revision() {
  const t = useT();
  const locale = useLocale();
  const start = useStartAttempt();
  const rev = useApiQuery<RevisionData>("/progress/revision", { locale });
  const profile = useApiQuery<LearningProfile>("/progress/learning-profile", { locale });
  const mastery = useApiQuery<MasteryView>("/progress/mastery", { locale, level: "category" });

  if (rev.isLoading) return <PageSkeleton rows={2} />;
  if (rev.error || !rev.data) return <ErrorState message={describeError(rev.error, t)} onRetry={() => void rev.refetch()} />;
  const r = rev.data;
  const weak = profile.data?.weaknessReport;
  const nothing = r.dueTopicsCount === 0 && r.mistakes === 0 && r.notReviewedRecently === 0 && (weak?.weakTopics.length ?? 0) === 0;

  const focus = (m: MasteryItem, n = 10) =>
    start.mutate({ kind: "adaptive", category: m.category?.slug, subcategory: m.subcategory?.slug, questionCount: n, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true });
  const session = (n: number) => start.mutate({ kind: "adaptive", questionCount: n, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true });

  const tiles = [
    { icon: AlarmClock, label: t("Topics due"), value: r.dueTopicsCount, hint: t("Scheduled by spaced repetition") },
    { icon: BookX, label: t("Mistakes"), value: r.mistakes, hint: t("In your notebook") },
    { icon: History, label: t("Not practiced recently"), value: r.notReviewedRecently, hint: t("Questions not seen for {n} days", { n: r.staleAfterDays }) },
    { icon: Eye, label: t("Never seen"), value: r.unseen, hint: t("Questions in the bank") },
  ];

  return (
    <div>
      <PageHeader title={t("Revision Center")} description={t("Everything worth revisiting now, and a one-click session to do it.")} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((x) => (
          <Card key={x.label} className="p-4">
            <div className="flex items-center justify-between text-sm text-muted"><span className="font-medium">{x.label}</span><x.icon className="h-4 w-4" aria-hidden /></div>
            <p className="tabular mt-2 text-2xl font-extrabold">{x.value.toLocaleString(locale)}</p>
            <p className="mt-1 text-xs text-muted">{x.hint}</p>
          </Card>
        ))}
      </div>

      <Card className="mt-6 p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-white"><Sparkles className="h-[18px] w-[18px]" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold">{t("Start a revision session")}</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted">{t("The learning engine mixes weak topics, topics due for review and new questions. Correction is immediate.")}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {r.adaptiveSession.sizes.map((n) => (
                <Button key={n} variant={n === 10 ? "accent" : "secondary"} disabled={start.isPending} onClick={() => session(n)}>{t("{n} questions", { n })}</Button>
              ))}
              {r.mistakes > 0 && (
                <Button variant="secondary" disabled={start.isPending} onClick={() => start.mutate({ kind: "mistakes", questionCount: 10, correctionMode: "IMMEDIATE" })}>{t("Retry mistakes only")}</Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      {nothing && (
        <div className="mt-6"><EmptyState title={t("Nothing to revise yet")} description={t("Answer some questions first. Topics appear here once the engine has enough answers to schedule them.")} /></div>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <section>
          <SectionTitle title={t("Overdue topics")} hint={t("Due for a review today or earlier.")} />
          {r.dueTopics.length === 0 ? <p className="text-sm text-muted">{t("No topic is due right now.")}</p> : (
            <Card className="divide-y divide-line">
              {r.dueTopics.map((m, i) => <TopicRow key={i} m={m} onPractice={() => focus(m)} busy={start.isPending} extra={m.nextReviewAt ? t("Due {d}", { d: timeAgo(m.nextReviewAt, locale) }) : undefined} />)}
            </Card>
          )}
        </section>

        <section>
          <SectionTitle title={t("Weak topics")} hint={t("Lowest mastery, with enough answers to be reliable.")} />
          {!weak || (weak.priorityAreas.length === 0 && weak.weakTopics.length === 0) ? <p className="text-sm text-muted">{t("No weak topic detected yet.")}</p> : (
            <Card className="divide-y divide-line">
              {[...weak.priorityAreas, ...weak.weakTopics].slice(0, 6).map((m, i) => <TopicRow key={i} m={m} onPractice={() => focus(m)} busy={start.isPending} />)}
            </Card>
          )}
        </section>
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <section>
          <SectionTitle title={t("Not practiced recently")} />
          <Card className="p-5 text-sm">
            {r.notReviewedRecently === 0 ? <p className="text-muted">{t("Everything you answered was practiced in the last {n} days.", { n: r.staleAfterDays })}</p> : (
              <p>{t("{n} questions have not been answered for more than {d} days. Revision sessions bring them back first when they are due.", { n: r.notReviewedRecently, d: r.staleAfterDays })}</p>
            )}
          </Card>
        </section>

        <section>
          <SectionTitle title={t("Mastery by category")} />
          {mastery.isLoading ? <div className="h-24 animate-pulse rounded-lg bg-surface-2" /> : (mastery.data?.categories?.length ?? 0) === 0 ? <p className="text-sm text-muted">{t("No category practiced yet.")}</p> : (
            <Card className="space-y-4 p-5">
              {mastery.data!.categories!.map((m) => (
                <div key={m.category?.slug}>
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-sm"><span className="font-semibold">{masteryName(m)}</span><span className="tabular text-muted">{m.mastery}%</span></div>
                  <MasteryBar item={m} />
                </div>
              ))}
            </Card>
          )}
        </section>
      </div>
    </div>
  );
}

function TopicRow({ m, onPractice, busy, extra }: { m: MasteryItem; onPractice: () => void; busy: boolean; extra?: string }) {
  const t = useT();
  return (
    <div className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold">{masteryName(m)}</p>
          <p className="truncate text-xs text-muted">{[masteryPath(m), extra].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2"><StatusBadge status={m.status} /><span className="tabular font-extrabold">{m.mastery}%</span></div>
      </div>
      <div className="mt-2"><MasteryBar item={m} /></div>
      <Button variant="ghost" size="sm" className="-ml-3 mt-1.5" disabled={busy} onClick={onPractice}>{t("Revise")}</Button>
    </div>
  );
}

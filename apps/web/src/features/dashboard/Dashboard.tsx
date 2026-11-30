import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Clock, Flame, Gauge, ListChecks, PlayCircle, Sparkles, Target, Trophy } from "lucide-react";
import { axisProps, C, tooltipStyle } from "../../components/charts";
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorState, PageHeader, PageSkeleton, ProgressBar, SectionTitle, Stat } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { LearningProfile, Overview, Revision, Statistics, WeakTopics } from "../../lib/types";
import { formatDuration, scoreTone, shortDay, timeAgo } from "../../lib/utils";
import { useAuth } from "../auth/AuthProvider";
import { useStartAttempt } from "../exam/useStartAttempt";
import { useLevelLabel } from "../exam/Results";
import { masteryTone } from "../../components/Mastery";

export function Dashboard() {
  const { user } = useAuth();
  const t = useT();
  const locale = useLocale();
  const start = useStartAttempt();
  const levelLabel = useLevelLabel();
  const overview = useApiQuery<Overview>("/progress", { locale });
  const stats = useApiQuery<Statistics>("/progress/statistics", { days: 7, locale });
  const weak = useApiQuery<WeakTopics>("/progress/weak-topics", { limit: 3, locale });
  const revision = useApiQuery<Revision>("/progress/revision", { locale });
  const profile = useApiQuery<LearningProfile>("/progress/learning-profile", { locale });

  if (overview.isLoading) return <PageSkeleton rows={2} />;
  if (overview.error || !overview.data) return <ErrorState message={describeError(overview.error, t)} onRetry={() => void overview.refetch()} />;

  const o = overview.data;
  const firstName = user?.name.split(" ")[0] ?? "";
  const isNew = o.totals.answers === 0 && o.totals.examsCompleted === 0 && !o.continueLearning;
  const weakItems = weak.data?.items.filter((w) => w.weak) ?? [];

  // One concrete next step, chosen from the learner's real data.
  type Next = { title: string; text: string; action: () => void; label: string; to?: string };
  let next: Next;
  const adaptive10 = () => start.mutate({ kind: "adaptive", questionCount: 10, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true });
  if (isNew) {
    next = { title: t("Answer your first 10 questions"), text: t("A short session builds your learning profile so the next ones can be personal."), label: t("Start now"), action: adaptive10 };
  } else if ((revision.data?.dueTopicsCount ?? 0) > 0) {
    const n = revision.data!.dueTopicsCount;
    next = { title: t("{n} topics are due for revision", { n }), text: t("Reviewing them now keeps what you learned from fading."), label: t("Start revision"), action: () => start.mutate({ kind: "adaptive", questionCount: 10, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true }) };
  } else if (weakItems[0]) {
    const w = weakItems[0];
    next = { title: t("Work on {name}", { name: w.subcategory.name }), text: t("You answered {p}% correctly here, the lowest of your topics.", { p: w.successRate }), label: t("Practice this topic"), action: () => start.mutate({ kind: "adaptive", category: w.category.slug, subcategory: w.subcategory.slug, questionCount: 10, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true }) };
  } else if (o.mistakesCount > 0) {
    next = { title: t("Clear {n} mistakes", { n: o.mistakesCount }), text: t("Answer them correctly once and they leave your notebook."), label: t("Retry mistakes"), action: () => start.mutate({ kind: "mistakes", questionCount: 10, correctionMode: "IMMEDIATE" }) };
  } else {
    next = { title: t("Keep your streak going"), text: t("An adaptive session picks up where your profile says it helps most."), label: t("Start a session"), action: adaptive10 };
  }

  const chartData = (stats.data?.series ?? []).map((d) => ({ day: shortDay(d.date, locale), [t("Correct")]: d.correct, [t("Incorrect")]: d.answered - d.correct }));
  const hasActivity = (stats.data?.series ?? []).some((d) => d.answered > 0);

  return (
    <div>
      <PageHeader
        title={t("Hello, {name}", { name: firstName })}
        description={o.dailyGoal.reached ? t("Daily goal reached. Anything more is a bonus.") : t("{n} questions to reach today's goal.", { n: Math.max(0, o.dailyGoal.target - o.dailyGoal.answeredToday) })}
      />

      {o.continueLearning && (
        <Card className="mb-6 flex flex-wrap items-center justify-between gap-4 border-accent/40 bg-accent-soft p-5">
          <div>
            <p className="font-bold">{t("Continue where you stopped")}</p>
            <p className="text-sm text-muted">
              {o.continueLearning.mode === "EXAM" ? t("Examination") : t("Practice")} · {t("{a} of {n} answered", { a: o.continueLearning.answeredCount, n: o.continueLearning.totalQuestions })}
            </p>
            <ProgressBar className="mt-3 w-64 max-w-full" value={(o.continueLearning.answeredCount / Math.max(1, o.continueLearning.totalQuestions)) * 100} label={t("Progress")} />
          </div>
          <ButtonLink to={`/exam/${o.continueLearning.attemptId}`}><PlayCircle className="h-4 w-4" aria-hidden />{t("Resume")}</ButtonLink>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="p-4">
          <div className="flex items-center justify-between text-sm text-muted"><span className="font-medium">{t("Daily goal")}</span><Target className="h-4 w-4" aria-hidden /></div>
          <p className="tabular mt-2 text-2xl font-extrabold">{o.dailyGoal.answeredToday}<span className="text-base font-semibold text-muted"> / {o.dailyGoal.target}</span></p>
          <ProgressBar className="mt-3" value={o.dailyGoal.percent} tone={o.dailyGoal.reached ? "success" : "accent"} label={t("Daily goal")} />
        </Card>
        <Stat label={t("Study streak")} icon={<Flame className="h-4 w-4" aria-hidden />} value={t("{n} days", { n: o.streak.current })} sub={t("Longest: {n} days", { n: o.streak.longest })} />
        <Stat label={t("Questions answered")} icon={<ListChecks className="h-4 w-4" aria-hidden />} value={o.totals.questionsAnswered.toLocaleString(locale)} sub={t("{n} graded answers", { n: o.totals.answers })} />
        <Stat label={t("Accuracy")} icon={<Gauge className="h-4 w-4" aria-hidden />} value={o.totals.answers ? `${o.totals.successRate}%` : "–"} sub={o.totals.answers ? t("{c} correct, {i} incorrect", { c: o.totals.correct, i: o.totals.incorrect }) : t("No graded answers yet")} />
        <Stat label={t("Average exam score")} icon={<Trophy className="h-4 w-4" aria-hidden />} value={o.totals.averageScore === null ? "–" : `${o.totals.averageScore.toLocaleString(locale)} / 20`} sub={t("{n} exams completed", { n: o.totals.examsCompleted })} />
        <Stat label={t("Study time")} icon={<Clock className="h-4 w-4" aria-hidden />} value={o.studyTimeSeconds ? formatDuration(o.studyTimeSeconds) : "–"} sub={t("Time spent in submitted exams")} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-white"><Sparkles className="h-[18px] w-[18px]" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-muted">{t("Recommended next")}</p>
                <h2 className="mt-0.5 text-lg font-bold">{next.title}</h2>
                <p className="mt-1 text-sm text-muted">{next.text}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="accent" loading={start.isPending} onClick={next.action}>{next.label}</Button>
                  <ButtonLink variant="ghost" to="/app/feed">{t("See Smart Feed")}</ButtonLink>
                </div>
              </div>
            </div>
          </Card>

          <section>
            <SectionTitle title={t("Last 7 days")} hint={t("Graded answers per day")} />
            <Card className="p-4">
              {stats.isLoading ? <div className="h-52 animate-pulse rounded bg-surface-2" /> : stats.error ? <ErrorState message={describeError(stats.error, t)} onRetry={() => void stats.refetch()} /> : !hasActivity ? (
                <p className="py-10 text-center text-sm text-muted">{t("No answers this week yet. Your daily activity will appear here.")}</p>
              ) : (
                <div className="h-56" role="img" aria-label={t("Bar chart of correct and incorrect answers over the last 7 days")}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={C.line} />
                      <XAxis dataKey="day" {...axisProps} />
                      <YAxis allowDecimals={false} {...axisProps} />
                      <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "rgb(var(--surface-2))" }} />
                      <Bar dataKey={t("Correct")} stackId="a" fill={C.success} />
                      <Bar dataKey={t("Incorrect")} stackId="a" fill={C.danger} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </section>

          <section>
            <SectionTitle title={t("Recent examinations")} action={<Link to="/app/progress" className="text-sm font-semibold text-accent hover:underline">{t("All progress")}</Link>} />
            {o.recentExams.length === 0 ? (
              <EmptyState title={t("No exam submitted yet")} description={t("Finish a practice or exam session and it will show up here with its score.")} action={<ButtonLink to="/app/exams">{t("Explore exams")}</ButtonLink>} />
            ) : (
              <Card className="divide-y divide-line">
                {o.recentExams.map((e) => (
                  <Link key={e.id} to={`/app/results/${e.id}`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-surface-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{e.title ?? (e.mode === "EXAM" ? t("Examination") : t("Practice"))}</p>
                      <p className="text-xs text-muted">{e.submittedAt ? timeAgo(e.submittedAt, locale) : ""} · {t("{n} questions", { n: e.totalQuestions })}</p>
                    </div>
                    {e.score && (
                      <>
                        <Badge tone={scoreTone(e.score.outOf20)}>{levelLabel(e.score.level)}</Badge>
                        <span className="tabular w-16 text-right font-extrabold">{e.score.outOf20.toLocaleString(locale, { maximumFractionDigits: 2 })}<span className="text-xs text-muted">/20</span></span>
                      </>
                    )}
                  </Link>
                ))}
              </Card>
            )}
          </section>
        </div>

        <div className="space-y-6">
          <section>
            <SectionTitle title={t("Weakest topics")} />
            {weak.isLoading ? <div className="h-32 animate-pulse rounded-lg bg-surface-2" /> : weak.error ? <ErrorState message={describeError(weak.error, t)} onRetry={() => void weak.refetch()} /> : (weak.data?.items.length ?? 0) === 0 ? (
              <EmptyState title={t("Not enough data yet")} description={t("After about 3 answers in a topic, your weakest ones are listed here.")} />
            ) : (
              <Card className="divide-y divide-line">
                {weak.data!.items.map((w) => (
                  <div key={`${w.category.slug}/${w.subcategory.slug}`} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{w.subcategory.name}</p>
                        <p className="text-xs text-muted">{w.category.name} · {t("{n} answers", { n: w.answers })}</p>
                      </div>
                      <span className="tabular font-extrabold">{w.successRate}%</span>
                    </div>
                    <ProgressBar className="mt-2" value={w.successRate} tone={masteryTone(w.successRate)} label={w.subcategory.name} />
                    <Button variant="ghost" size="sm" className="-ml-3 mt-1.5" disabled={start.isPending} onClick={() => start.mutate({ kind: "adaptive", category: w.category.slug, subcategory: w.subcategory.slug, questionCount: 10, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true })}>
                      {t("Practice")}
                    </Button>
                  </div>
                ))}
              </Card>
            )}
          </section>

          <section>
            <SectionTitle title={t("Learning progress")} />
            <Card className="p-5">
              {profile.data?.overall.mastery != null ? (
                <>
                  <p className="tabular text-3xl font-extrabold">{profile.data.overall.mastery}%<span className="ml-2 text-sm font-semibold text-muted">{t("overall mastery")}</span></p>
                  <ProgressBar className="mt-3" value={profile.data.overall.mastery} tone={masteryTone(profile.data.overall.mastery)} label={t("Overall mastery")} />
                  <p className="mt-3 text-sm text-muted">{t("{s} subjects and {n} topics practiced.", { s: profile.data.overall.practicedSubjects, n: profile.data.overall.practicedTopics })}</p>
                </>
              ) : (
                <p className="text-sm text-muted">{t("Your mastery appears after you answer a few graded questions.")}</p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <Link to="/app/mistakes" className="rounded-md bg-surface-2 px-3 py-2.5 hover:bg-line"><span className="tabular block text-lg font-extrabold">{o.mistakesCount}</span><span className="text-muted">{t("mistakes to review")}</span></Link>
                <Link to="/app/bookmarks" className="rounded-md bg-surface-2 px-3 py-2.5 hover:bg-line"><span className="tabular block text-lg font-extrabold">{o.bookmarksCount}</span><span className="text-muted">{t("bookmarks")}</span></Link>
              </div>
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}

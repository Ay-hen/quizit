import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Lightbulb } from "lucide-react";
import { axisProps, C, tooltipStyle } from "../../components/charts";
import { MasteryBar, masteryName, masteryPath, masteryTone, StatusBadge } from "../../components/Mastery";
import { Button, Card, EmptyState, ErrorState, PageHeader, PageSkeleton, SectionTitle, Segmented, Skeleton } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { Difficulty, LearningAnalytics, MasteryItem, MasteryView, Statistics, WeakTopics } from "../../lib/types";
import { DIFFICULTY_ORDER, shortDay, timeAgo } from "../../lib/utils";
import { useStartAttempt } from "../exam/useStartAttempt";

type Days = 7 | 30 | 90;

function ChartCard({ title, hint, children, label }: { title: string; hint?: string; children: ReactNode; label: string }) {
  return (
    <section>
      <SectionTitle title={title} hint={hint} />
      <Card className="p-4"><div className="h-60" role="img" aria-label={label}>{children}</div></Card>
    </section>
  );
}

function TopicList({ items, empty }: { items: MasteryItem[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <Card className="divide-y divide-line">
      {items.map((m, i) => (
        <div key={i} className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="truncate font-semibold">{masteryName(m)}</p><p className="truncate text-xs text-muted">{masteryPath(m)}</p></div>
            <div className="flex shrink-0 items-center gap-2"><StatusBadge status={m.status} /><span className="tabular font-extrabold">{m.mastery}%</span></div>
          </div>
          <div className="mt-2"><MasteryBar item={m} /></div>
        </div>
      ))}
    </Card>
  );
}

export function Analytics() {
  const t = useT();
  const locale = useLocale();
  const start = useStartAttempt();
  const [days, setDays] = useState<Days>(30);

  const stats = useApiQuery<Statistics>("/progress/statistics", { days, locale }, { keepPrevious: true });
  const an = useApiQuery<LearningAnalytics>("/progress/learning-analytics", { days, locale }, { keepPrevious: true });
  const weak = useApiQuery<WeakTopics>("/progress/weak-topics", { limit: 8, minAnswers: 3, locale });
  const subs = useApiQuery<MasteryView>("/progress/mastery", { level: "subcategory", locale });

  const header = (
    <PageHeader
      title={t("My Progress")}
      description={t("Computed from your graded answers only. Nothing is estimated for days you did not study.")}
      actions={<Segmented label={t("Period")} value={days} onChange={setDays} options={[{ value: 7, label: t("7 days") }, { value: 30, label: t("30 days") }, { value: 90, label: t("90 days") }]} />}
    />
  );

  if (an.isLoading || stats.isLoading) return <div>{header}<PageSkeleton rows={2} /></div>;
  if (an.error || !an.data || stats.error || !stats.data) {
    return <div>{header}<ErrorState message={describeError(an.error ?? stats.error, t)} onRetry={() => { void an.refetch(); void stats.refetch(); }} /></div>;
  }

  const a = an.data;
  const s = stats.data;
  const totalAnswers = s.correctVsIncorrect.correct + s.correctVsIncorrect.incorrect;
  if (a.overall.gradedAnswers === 0 && totalAnswers === 0) {
    return (
      <div>{header}
        <EmptyState title={t("No data to analyse yet")} description={t("Answer a few questions and your mastery, accuracy and consistency charts will appear here.")} action={<Button loading={start.isPending} onClick={() => start.mutate({ kind: "adaptive", questionCount: 10, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true })}>{t("Start a 10-question session")}</Button>} />
      </div>
    );
  }

  const masteryTime = a.improvementOverTime.filter((p) => p.overall !== null).map((p) => ({ day: shortDay(p.date, locale), [t("Mastery")]: p.overall }));
  const examTime = s.exams.map((e) => ({ day: shortDay(e.date, locale), [t("Score")]: e.scoreOutOf20 }));
  const daily = a.questionsOverTime.map((d) => ({ day: shortDay(d.date, locale), [t("Answered")]: d.answered }));
  const diff = DIFFICULTY_ORDER.map((d: Difficulty) => ({ name: { easy: t("Easy"), medium: t("Medium"), hard: t("Hard") }[d], [t("Accuracy")]: a.accuracyByDifficulty[d].accuracy ?? 0, attempts: a.accuracyByDifficulty[d].attempts }));
  const cats = a.masteryByCategory.map((m) => ({ name: masteryName(m), [t("Mastery")]: m.mastery }));
  const pie = [{ name: t("Correct"), value: s.correctVsIncorrect.correct, fill: C.success }, { name: t("Incorrect"), value: s.correctVsIncorrect.incorrect, fill: C.danger }];
  const c = a.consistency;

  return (
    <div>
      {header}

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          [t("Active days"), `${c.activeDays} / ${c.totalDays}`, `${c.activeRatio}%`],
          [t("Current streak"), t("{n} days", { n: c.currentStreak }), t("Longest in period: {n}", { n: c.longestStreakInWindow })],
          [t("Overall mastery"), a.overall.mastery === null ? "–" : `${a.overall.mastery}%`, t("{n} graded answers", { n: a.overall.gradedAnswers })],
        ].map(([k, v, sub]) => (
          <Card key={k} className="p-4"><p className="text-sm font-medium text-muted">{k}</p><p className="tabular mt-2 text-2xl font-extrabold">{v}</p><p className="mt-1 text-xs text-muted">{sub}</p></Card>
        ))}
      </div>

      {a.recommendations.length > 0 && (
        <section className="mt-8">
          <SectionTitle title={t("Suggestions")} />
          <div className="space-y-2">
            {a.recommendations.map((r, i) => (
              <Card key={i} className="flex flex-wrap items-center gap-3 p-4">
                <Lightbulb className={`h-4 w-4 shrink-0 ${r.severity === "warning" ? "text-warn" : r.severity === "positive" ? "text-success" : "text-accent"}`} aria-hidden />
                <p className="min-w-0 flex-1 text-sm">{r.text}</p>
                {r.action && (
                  <Button size="sm" variant="secondary" disabled={start.isPending} onClick={() => start.mutate({ kind: "adaptive", category: r.action!.category, subcategory: r.action!.subcategory, questionCount: r.action!.questionCount, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true })}>{t("Start")}</Button>
                )}
              </Card>
            ))}
          </div>
        </section>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <ChartCard title={t("Mastery over time")} hint={t("Weighted across categories")} label={t("Line chart of overall mastery over the selected period")}>
          {masteryTime.length < 2 ? <p className="py-20 text-center text-sm text-muted">{t("Not enough history for this period.")}</p> : (
            <ResponsiveContainer width="100%" height="100%"><LineChart data={masteryTime} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}><CartesianGrid vertical={false} stroke={C.line} /><XAxis dataKey="day" {...axisProps} minTickGap={24} /><YAxis domain={[0, 100]} unit="%" {...axisProps} /><Tooltip contentStyle={tooltipStyle} /><Line type="monotone" dataKey={t("Mastery")} stroke={C.accent} strokeWidth={2.5} dot={false} connectNulls /></LineChart></ResponsiveContainer>
          )}
        </ChartCard>

        <ChartCard title={t("Exam scores")} hint={t("Out of 20, per submitted exam")} label={t("Line chart of exam scores")}>
          {examTime.length === 0 ? <p className="py-20 text-center text-sm text-muted">{t("No exam submitted in this period.")}</p> : (
            <ResponsiveContainer width="100%" height="100%"><LineChart data={examTime} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}><CartesianGrid vertical={false} stroke={C.line} /><XAxis dataKey="day" {...axisProps} minTickGap={24} /><YAxis domain={[0, 20]} {...axisProps} /><Tooltip contentStyle={tooltipStyle} /><Line type="monotone" dataKey={t("Score")} stroke={C.primary} strokeWidth={2.5} dot={{ r: 3 }} /></LineChart></ResponsiveContainer>
          )}
        </ChartCard>

        <ChartCard title={t("Questions answered per day")} label={t("Bar chart of questions answered per day")}>
          <ResponsiveContainer width="100%" height="100%"><BarChart data={daily} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}><CartesianGrid vertical={false} stroke={C.line} /><XAxis dataKey="day" {...axisProps} minTickGap={24} /><YAxis allowDecimals={false} {...axisProps} /><Tooltip contentStyle={tooltipStyle} cursor={{ fill: "rgb(var(--surface-2))" }} /><Bar dataKey={t("Answered")} fill={C.accent} radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer>
        </ChartCard>

        <ChartCard title={t("Correct vs incorrect")} label={t("Donut chart of correct and incorrect answers")}>
          {totalAnswers === 0 ? <p className="py-20 text-center text-sm text-muted">{t("No graded answers in this period.")}</p> : (
            <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={pie} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2} stroke="none">{pie.map((p) => <Cell key={p.name} fill={p.fill} />)}</Pie><Tooltip contentStyle={tooltipStyle} /><Legend /></PieChart></ResponsiveContainer>
          )}
        </ChartCard>

        <ChartCard title={t("Accuracy by difficulty")} hint={t("Share of correct answers")} label={t("Bar chart of accuracy by difficulty")}>
          <ResponsiveContainer width="100%" height="100%"><BarChart data={diff} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}><CartesianGrid vertical={false} stroke={C.line} /><XAxis dataKey="name" {...axisProps} /><YAxis domain={[0, 100]} unit="%" {...axisProps} /><Tooltip contentStyle={tooltipStyle} cursor={{ fill: "rgb(var(--surface-2))" }} formatter={(v, _n, item) => [`${String(v)}% (${(item.payload as { attempts: number }).attempts} ${t("answers")})`, t("Accuracy")]} /><Bar dataKey={t("Accuracy")} radius={[3, 3, 0, 0]}>{diff.map((d, i) => <Cell key={i} fill={C[masteryTone(d[t("Accuracy")] as number)]} />)}</Bar></BarChart></ResponsiveContainer>
        </ChartCard>

        <ChartCard title={t("Mastery by category")} label={t("Bar chart of mastery by category")}>
          {cats.length === 0 ? <p className="py-20 text-center text-sm text-muted">{t("No category practiced yet.")}</p> : (
            <ResponsiveContainer width="100%" height="100%"><BarChart data={cats} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}><CartesianGrid horizontal={false} stroke={C.line} /><XAxis type="number" domain={[0, 100]} unit="%" {...axisProps} /><YAxis type="category" dataKey="name" width={96} {...axisProps} /><Tooltip contentStyle={tooltipStyle} cursor={{ fill: "rgb(var(--surface-2))" }} /><Bar dataKey={t("Mastery")} fill={C.accent} radius={[0, 3, 3, 0]} /></BarChart></ResponsiveContainer>
          )}
        </ChartCard>
      </div>

      <section className="mt-8">
        <SectionTitle title={t("Mastery by subcategory")} />
        {subs.isLoading ? <Skeleton className="h-32" /> : (subs.data?.subcategories?.length ?? 0) === 0 ? <p className="text-sm text-muted">{t("No subcategory practiced yet.")}</p> : (
          <Card className="grid gap-x-8 gap-y-4 p-5 sm:grid-cols-2">
            {subs.data!.subcategories!.map((m, i) => (
              <div key={i}><div className="mb-1.5 flex justify-between gap-2 text-sm"><span className="truncate font-semibold">{masteryName(m)}</span><span className="tabular text-muted">{m.mastery}%</span></div><MasteryBar item={m} /></div>
            ))}
          </Card>
        )}
      </section>

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <section><SectionTitle title={t("Strongest topics")} /><TopicList items={a.strongestTopics} empty={t("Topics appear after enough answers per concept.")} /></section>
        <section><SectionTitle title={t("Weakest topics")} /><TopicList items={a.weakestTopics} empty={t("Topics appear after enough answers per concept.")} /></section>
        <section>
          <SectionTitle title={t("Topics requiring revision")} />
          {a.topicsRequiringRevision.length === 0 ? <p className="text-sm text-muted">{t("Nothing is due for revision.")}</p> : (
            <Card className="divide-y divide-line">
              {a.topicsRequiringRevision.map((m, i) => (
                <div key={i} className="flex items-center justify-between gap-3 p-4"><div className="min-w-0"><p className="truncate font-semibold">{masteryName(m)}</p><p className="text-xs text-muted">{m.lastPracticedAt ? t("Last practiced {d}", { d: timeAgo(m.lastPracticedAt, locale) }) : masteryPath(m)}</p></div><span className="tabular font-extrabold">{m.mastery}%</span></div>
              ))}
            </Card>
          )}
        </section>
        <section>
          <SectionTitle title={t("Weakest subcategories")} hint={t("Success rate over all your answers")} />
          {(weak.data?.items.length ?? 0) === 0 ? <p className="text-sm text-muted">{t("Not enough data yet.")}</p> : (
            <Card className="divide-y divide-line">
              {weak.data!.items.map((w) => (
                <div key={`${w.category.slug}/${w.subcategory.slug}`} className="flex items-center justify-between gap-3 p-4"><div className="min-w-0"><p className="truncate font-semibold">{w.subcategory.name}</p><p className="text-xs text-muted">{w.category.name} · {t("{n} answers", { n: w.answers })}</p></div><span className="tabular font-extrabold">{w.successRate}%</span></div>
              ))}
            </Card>
          )}
        </section>
      </div>
    </div>
  );
}

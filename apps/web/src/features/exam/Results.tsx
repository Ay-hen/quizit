import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { Award, Bookmark, BookmarkCheck, CheckCircle2, Circle, MinusCircle, RotateCcw, Sparkles, XCircle } from "lucide-react";
import { ApiError, describeError, post } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { ExamResults, NewAchievement, PerformanceLevel, ResultQuestion } from "../../lib/types";
import { cn, formatDate, formatDuration, LEVEL_TONE } from "../../lib/utils";
import { Badge, Button, ButtonLink, Card, DifficultyBadge, ErrorState, PageSkeleton, ProgressBar, SectionTitle, Segmented, useToast } from "../../components/ui";
import { useStartAttempt, type StartRequest } from "./useStartAttempt";

export function useLevelLabel() {
  const t = useT();
  return (level: PerformanceLevel) =>
    ({
      excellent: t("Excellent"),
      very_good: t("Very good"),
      good: t("Good"),
      needs_improvement: t("Needs improvement"),
      keep_practicing: t("Keep practicing"),
    })[level];
}

function QuestionReview({ q }: { q: ResultQuestion }) {
  const t = useT();
  const toast = useToast();
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => post("/bookmarks", { questionId: q.id }),
    onSuccess: () => {
      setSaved(true);
      toast("success", t("Question saved to bookmarks"));
    },
    onError: (e) => toast("danger", describeError(e, t)),
  });
  const status = q.isCorrect === null ? "unanswered" : q.isCorrect ? "correct" : "incorrect";
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-bold tabular text-muted">#{q.number}</span>
        <span className="text-muted">{q.category.name} · {q.subcategory.name}</span>
        <DifficultyBadge difficulty={q.difficulty} />
        <Badge tone={status === "correct" ? "success" : status === "incorrect" ? "danger" : "neutral"} className="ml-auto">
          {status === "correct" ? t("Correct") : status === "incorrect" ? t("Incorrect") : t("Unanswered")}
        </Badge>
      </div>
      <p className="mt-3 whitespace-pre-wrap font-semibold leading-snug">{q.text}</p>
      <ul className="mt-4 space-y-2">
        {q.options.map((o) => {
          const picked = q.selectedOptionId === o.id;
          return (
            <li
              key={o.id}
              className={cn(
                "flex items-start gap-3 rounded-md border px-3.5 py-2.5 text-sm",
                o.isCorrect ? "border-success/50 bg-success-soft" : picked ? "border-danger/50 bg-danger-soft" : "border-line",
              )}
            >
              {o.isCorrect ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /> : picked ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted/50" aria-hidden />}
              <span className="whitespace-pre-wrap break-words">{o.text}</span>
              <span className="sr-only">{o.isCorrect ? t("Correct answer") : picked ? t("Your answer") : ""}</span>
              {picked && <span className="ml-auto shrink-0 text-xs font-semibold text-muted">{t("Your answer")}</span>}
            </li>
          );
        })}
      </ul>
      {q.explanation && (
        <div className="mt-4 rounded-md bg-surface-2 px-4 py-3 text-sm">
          <p className="mb-1 font-bold">{t("Explanation")}</p>
          <p className="whitespace-pre-wrap leading-relaxed text-ink/90">{q.explanation}</p>
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <Button variant="ghost" size="sm" disabled={saved} loading={save.isPending} onClick={() => save.mutate()}>
          {saved ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
          {saved ? t("Saved") : t("Save question")}
        </Button>
      </div>
    </Card>
  );
}

function NewAchievements({ items }: { items: NewAchievement[] }) {
  const t = useT();
  if (items.length === 0) return null;
  return (
    <section aria-label={t("New achievements")} className="mb-6 rounded-lg border border-accent/30 bg-accent-soft p-4">
      <p className="mb-3 flex items-center gap-2 font-bold text-accent"><Award className="h-4 w-4" aria-hidden />{t("Achievement unlocked")}</p>
      <div className="flex flex-wrap gap-3">
        {items.map((a, i) => (
          <div key={a.code} className="pop-in flex items-center gap-3 rounded-md bg-surface px-4 py-3 shadow-card" style={{ animationDelay: `${i * 120}ms` }}>
            <Sparkles className="h-5 w-5 text-accent" aria-hidden />
            <div>
              <p className="text-sm font-bold">{a.name}</p>
              <p className="text-xs text-muted">{a.description}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Turns the stored description of this attempt into a request for a brand new draw and shuffle. */
function retryRequest(plan: NonNullable<ExamResults["attempt"]["retry"]>): StartRequest {
  const { kind, ...p } = plan;
  if (kind === "mistakes") {
    return { kind, questionCount: p.questionCount, correctionMode: p.correctionMode, category: p.category, subcategory: p.subcategory, difficulty: p.difficulty };
  }
  if (kind === "adaptive") {
    return { kind, questionCount: p.questionCount, mode: p.mode, correctionMode: p.correctionMode, randomOrder: true, category: p.category, subcategory: p.subcategory, timeLimitMinutes: p.timeLimitMinutes };
  }
  return { kind: "standard", ...p, randomOrder: true };
}

export function Results() {
  const { id = "" } = useParams();
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const location = useLocation();
  const start = useStartAttempt();
  const levelLabel = useLevelLabel();
  const [filter, setFilter] = useState<"all" | "incorrect" | "unanswered">("all");
  const { data, error, isLoading, refetch } = useApiQuery<ExamResults>(`/exams/${id}/results`, undefined, { staleTime: 5 * 60_000 });
  const fresh = (location.state as { newAchievements?: NewAchievement[] } | null)?.newAchievements ?? [];

  useEffect(() => {
    // Not submitted yet: go back to the running exam.
    if (error instanceof ApiError && error.code === "ATTEMPT_NOT_SUBMITTED") navigate(`/exam/${id}`, { replace: true });
  }, [error, id, navigate]);

  if (isLoading) return <PageSkeleton rows={2} />;
  if (error || !data) return <ErrorState message={describeError(error, t)} onRetry={() => void refetch()} />;

  const { score, attempt, byCategory, questions } = data;
  const tone = LEVEL_TONE[score.level];
  const toneText = { success: "text-success", accent: "text-accent", warn: "text-warn", danger: "text-danger" }[tone];
  const weakest = [...byCategory].sort((a, b) => a.percent - b.percent)[0];
  // Topics where something was missed, worst first: what to revise.
  const toRevise = Object.values(
    questions.reduce<Record<string, { name: string; missed: number; total: number }>>((acc, q) => {
      const key = q.subcategory.name;
      const row = (acc[key] ??= { name: key, missed: 0, total: 0 });
      row.total += 1;
      if (q.isCorrect !== true) row.missed += 1;
      return acc;
    }, {}),
  )
    .filter((r) => r.missed > 0)
    .sort((a, b) => b.missed / b.total - a.missed / a.total || b.missed - a.missed)
    .slice(0, 5);
  const reviewIncorrect = () => {
    setFilter(score.incorrect > 0 ? "incorrect" : "unanswered");
    document.getElementById("question-review")?.scrollIntoView({ behavior: "smooth" });
  };
  const shown = questions.filter((q) => (filter === "all" ? true : filter === "incorrect" ? q.isCorrect === false : q.isCorrect === null));

  return (
    <div>
      <NewAchievements items={fresh} />

      <Card className="p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="text-sm font-semibold text-muted">
              {attempt.submittedAt ? formatDate(attempt.submittedAt, locale) : ""} · {attempt.mode === "EXAM" ? t("Examination") : t("Practice")}
            </p>
            <p className={cn("tabular mt-1 text-6xl font-extrabold", toneText)} aria-label={t("Score {s} out of 20", { s: score.outOf20 })}>
              {score.outOf20.toLocaleString(locale, { maximumFractionDigits: 2 })}
              <span className="text-2xl font-bold text-muted"> / 20</span>
            </p>
            <Badge tone={tone} className="mt-3">{levelLabel(score.level)}</Badge>
          </div>
          <dl className="grid grid-cols-2 gap-x-10 gap-y-4 sm:grid-cols-3">
            {[
              [t("Correct"), score.correct, "text-success"],
              [t("Incorrect"), score.incorrect, "text-danger"],
              [t("Unanswered"), score.unanswered, ""],
              [t("Accuracy"), `${score.percent}%`, ""],
              [t("Questions"), score.total, ""],
              [t("Time"), attempt.durationSeconds != null ? formatDuration(attempt.durationSeconds) : "–", ""],
            ].map(([k, v, c]) => (
              <div key={String(k)}>
                <dt className="text-xs font-medium text-muted">{k}</dt>
                <dd className={cn("tabular text-xl font-extrabold", c as string)}>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        <section>
          <SectionTitle title={t("What to do next")} />
          <div className="space-y-3">
            {attempt.retry && (
              <Card className="flex items-center justify-between gap-4 p-4">
                <div>
                  <p className="font-bold">{t("Retry this exam")}</p>
                  <p className="text-sm text-muted">{t("New questions order and new answer order, so you cannot rely on positions.")}</p>
                </div>
                <Button loading={start.isPending} onClick={() => start.mutate(retryRequest(attempt.retry!))}>
                  <RotateCcw className="h-4 w-4" aria-hidden />{t("Retry")}
                </Button>
              </Card>
            )}
            {score.incorrect + score.unanswered > 0 && (
              <Card className="flex items-center justify-between gap-4 p-4">
                <div>
                  <p className="font-bold">{t("Review your mistakes")}</p>
                  <p className="text-sm text-muted">{t("See the correct answers and explanations.")}</p>
                </div>
                <Button variant="secondary" onClick={reviewIncorrect}>{t("Review")}</Button>
              </Card>
            )}
            {score.incorrect > 0 && (
              <Card className="flex items-center justify-between gap-4 p-4">
                <div>
                  <p className="font-bold">{t("Retry your mistakes")}</p>
                  <p className="text-sm text-muted">{t("A short practice session made of questions you got wrong.")}</p>
                </div>
                <Button variant="accent" loading={start.isPending} onClick={() => start.mutate({ kind: "mistakes", questionCount: Math.min(10, Math.max(1, score.incorrect)), correctionMode: "IMMEDIATE" })}>
                  <RotateCcw className="h-4 w-4" aria-hidden />{t("Retry")}
                </Button>
              </Card>
            )}
            {weakest && weakest.percent < 70 && (
              <Card className="flex items-center justify-between gap-4 p-4">
                <div>
                  <p className="font-bold">{t("Strengthen {name}", { name: weakest.name })}</p>
                  <p className="text-sm text-muted">{t("{p}% correct in this exam.", { p: weakest.percent })}</p>
                </div>
                <ButtonLink variant="secondary" to={`/app/exams/configure?category=${weakest.slug}`}>{t("Practice")}</ButtonLink>
              </Card>
            )}
            <Card className="flex items-center justify-between gap-4 p-4">
              <div>
                <p className="font-bold">{t("Another adaptive session")}</p>
                <p className="text-sm text-muted">{t("10 questions picked from what you know least.")}</p>
              </div>
              <Button variant="secondary" loading={start.isPending} onClick={() => start.mutate({ kind: "adaptive", questionCount: 10, mode: "PRACTICE", correctionMode: "IMMEDIATE", randomOrder: true })}>
                {t("Start")}
              </Button>
            </Card>
            <div className="flex flex-wrap gap-2 pt-1">
              <ButtonLink to="/app/revision" variant="secondary">{t("Start a revision session")}</ButtonLink>
              <ButtonLink to="/app/exams" variant="secondary">{t("Explore exams")}</ButtonLink>
              <ButtonLink to="/app" variant="ghost">{t("Back to overview")}</ButtonLink>
            </div>
          </div>
        </section>

        {(byCategory.length > 0 || toRevise.length > 0) && (
          <section>
            <SectionTitle title={t("By category")} />
            <Card className="space-y-4 p-5">
              {byCategory.map((c) => (
                <div key={c.slug}>
                  <div className="mb-1.5 flex justify-between text-sm">
                    <span className="font-semibold">{c.name}</span>
                    <span className="tabular text-muted">{c.correct}/{c.total} · {c.percent}%</span>
                  </div>
                  <ProgressBar value={c.percent} tone={c.percent >= 70 ? "success" : c.percent >= 50 ? "warn" : "danger"} label={c.name} />
                </div>
              ))}
              {toRevise.length > 0 && (
                <div className="border-t border-line pt-4">
                  <p className="mb-2 text-sm font-bold">{t("Topics to revise")}</p>
                  <ul className="space-y-1 text-sm">
                    {toRevise.map((r) => (
                      <li key={r.name} className="flex justify-between gap-3">
                        <span>{r.name}</span>
                        <span className="tabular text-muted">{t("{m} of {n} missed", { m: r.missed, n: r.total })}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          </section>
        )}
      </div>

      <section id="question-review" className="mt-10 scroll-mt-20">
        <SectionTitle
          title={t("Question review")}
          action={
            <Segmented
              label={t("Filter questions")}
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: `${t("All")} (${questions.length})` },
                { value: "incorrect", label: `${t("Incorrect")} (${score.incorrect})` },
                { value: "unanswered", label: `${t("Unanswered")} (${score.unanswered})` },
              ]}
            />
          }
        />
        {shown.length === 0 ? (
          <Card className="flex items-center gap-3 p-6 text-sm text-muted"><MinusCircle className="h-5 w-5" aria-hidden />{t("No questions in this filter.")}</Card>
        ) : (
          <div className="space-y-4">{shown.map((q) => <QuestionReview key={q.id} q={q} />)}</div>
        )}
      </section>
      <p className="mt-8 text-center text-sm text-muted">
        <Link to="/app/progress" className="font-semibold text-accent hover:underline">{t("See your full progress")}</Link>
      </p>
    </div>
  );
}

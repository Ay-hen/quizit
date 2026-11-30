import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bookmark, BookmarkCheck, CheckCircle2, ChevronDown, Eye, EyeOff, Flag, Info, LogOut, Sparkles, Strikethrough, WifiOff, XCircle,
} from "lucide-react";
import { ApiError, del, describeError, get, post, put, serverNow } from "../../lib/api";
import { useT } from "../../lib/i18n";
import type { AttemptQuestion, AttemptView, ExamResults, SaveAnswerResult } from "../../lib/types";
import { cn, formatClock } from "../../lib/utils";
import { AnswerSync } from "./answer-sync";
import { Button, Dialog, DifficultyBadge, ErrorState, Menu, Notice, PageSkeleton, ProgressBar, useToast } from "../../components/ui";

export function ExamRunner() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const t = useT();
  const query = useQuery<AttemptView, ApiError>({
    queryKey: ["attempt", id],
    queryFn: ({ signal }) => get<AttemptView>(`/exams/${id}`, undefined, signal),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: (count, err) => err.status === 0 && count < 2,
  });

  useEffect(() => {
    // Already submitted: the exam screen has nothing left to do.
    if (query.error?.code === "ATTEMPT_CLOSED") navigate(`/app/results/${id}`, { replace: true });
  }, [query.error, id, navigate]);

  if (query.isLoading || query.error?.code === "ATTEMPT_CLOSED") {
    return <div className="mx-auto max-w-5xl p-6"><PageSkeleton rows={1} /></div>;
  }
  if (query.error || !query.data) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <ErrorState message={describeError(query.error, t)} onRetry={() => void query.refetch()} />
        <p className="mt-4 text-center"><Link to="/app" className="text-sm font-semibold text-accent">{t("Back to overview")}</Link></p>
      </div>
    );
  }
  return <Runner key={id} view={query.data} />;
}

type RevealMap = Record<string, NonNullable<AttemptQuestion["reveal"]>>;

function loadSet(key: string): Set<string> {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Sent with an answer; the server only keeps the response time in IMMEDIATE correction mode. */
type SaveMeta = { timeSpentSeconds: number };

/** Errors that sending the same answer again cannot fix. Network errors, 5xx, 408 and 429 can be retried. */
function isRetryableSaveError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 0 || err.status >= 500 || err.status === 408 || err.status === 429;
}

/** Submitting was refused on the client because some answers are not saved on the server. */
class SaveIncompleteError extends Error {
  constructor(public readonly unsaved: string[]) {
    super("Some answers could not be saved");
    this.name = "SaveIncompleteError";
  }
}

const isOutOfSync = (err: unknown) => err instanceof ApiError && err.code === "ANSWERS_OUT_OF_SYNC";

function outOfSyncQuestionIds(err: unknown): string[] {
  if (!(err instanceof ApiError) || err.code !== "ANSWERS_OUT_OF_SYNC") return [];
  const ids = (err.details as { questionIds?: unknown } | undefined)?.questionIds;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
}

function Runner({ view }: { view: AttemptView }) {
  const { attempt, questions } = view;
  const id = attempt.id;
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const immediate = attempt.correctionMode === "IMMEDIATE";
  const total = questions.length;

  const [index, setIndex] = useState(() => {
    const first = questions.findIndex((q) => !q.selectedOptionId);
    return first === -1 ? 0 : first;
  });
  const [answers, setAnswers] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(questions.map((q) => [q.id, q.selectedOptionId])),
  );
  const [reveals, setReveals] = useState<RevealMap>(() =>
    Object.fromEntries(questions.flatMap((q) => (q.reveal ? [[q.id, q.reveal]] : []))),
  );
  const [flagged, setFlagged] = useState(() => loadSet(`qcm.flag.${id}`));
  const [crossMode, setCrossMode] = useState(false);
  const [crossed, setCrossed] = useState<Record<string, string[]>>({});
  const [bookmarked, setBookmarked] = useState<Set<string>>(new Set());
  const [showTimer, setShowTimer] = useState(true);
  const [navOpen, setNavOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [announce, setAnnounce] = useState("");

  const q = questions[index]!;
  const shownAt = useRef(Date.now());
  useEffect(() => {
    shownAt.current = Date.now();
  }, [index]);

  // ----------------------------------------------------------- countdown
  // The deadline comes from the server and is compared against the server clock
  // (offset measured from response headers), so a wrong device clock cannot extend the time.
  const deadline = attempt.deadline ? Date.parse(attempt.deadline) : null;
  const secondsLeft = useCallback(
    () => (deadline === null ? null : Math.max(0, Math.ceil((deadline - serverNow()) / 1000))),
    [deadline],
  );
  const [remaining, setRemaining] = useState<number | null>(secondsLeft);
  useEffect(() => {
    if (deadline === null) return;
    const tick = () => setRemaining(secondsLeft());
    tick();
    const h = setInterval(tick, 500);
    return () => clearInterval(h);
  }, [deadline, secondsLeft]);

  useEffect(() => {
    if (remaining === 300) setAnnounce(t("5 minutes left"));
    if (remaining === 60) setAnnounce(t("1 minute left"));
  }, [remaining, t]);

  // ------------------------------------------------------------------ saving
  // Every selection is sent to the server as soon as it is made, in both correction modes. The
  // server is the source of truth: an answer only counts once it acknowledged it. AnswerSync keeps
  // one request at a time per question, remembers failures and retries them (see answer-sync.ts).
  const syncRef = useRef<AnswerSync<SaveMeta, SaveAnswerResult> | null>(null);
  if (syncRef.current === null) {
    syncRef.current = new AnswerSync<SaveMeta, SaveAnswerResult>({
      initial: Object.fromEntries(questions.map((x) => [x.id, x.selectedOptionId])),
      save: (qid, optionId, meta) =>
        put<SaveAnswerResult>(`/exams/${id}/answers/${qid}`, {
          optionId,
          ...(immediate && meta ? { timeSpentSeconds: meta.timeSpentSeconds } : {}),
        }),
      onSaved: (qid, _optionId, res) => {
        // IMMEDIATE mode: the server graded the answer, show the result and its explanation.
        if (res.correct !== undefined) {
          setReveals((r) => ({
            ...r,
            [qid]: { correct: res.correct === true, correctOptionId: res.correctOptionId ?? null, explanation: res.explanation ?? "" },
          }));
        }
      },
      isRetryable: isRetryableSaveError,
    });
  }
  const sync = syncRef.current;
  useEffect(() => {
    sync.resume();
    return () => sync.dispose();
  }, [sync]);

  const { saving, failed } = useSyncExternalStore(sync.subscribe, sync.getSnapshot);
  const savingCount = saving.size;
  const failedEntries = Object.entries(failed);
  const retryableFailedCount = failedEntries.filter(([, f]) => f.retryable).length;

  const retryFailed = useCallback(() => void sync.retryFailed(), [sync]);
  useEffect(() => {
    window.addEventListener("online", retryFailed);
    return () => window.removeEventListener("online", retryFailed);
  }, [retryFailed]);

  /** Reloads what the server holds and shows that, e.g. when an answer was already given elsewhere. */
  const resyncFromServer = useCallback(async () => {
    try {
      const fresh = await get<AttemptView>(`/exams/${id}`);
      const server = Object.fromEntries(fresh.questions.map((x) => [x.id, x.selectedOptionId]));
      sync.adopt(server);
      setAnswers(server);
      setReveals(Object.fromEntries(fresh.questions.flatMap((x) => (x.reveal ? [[x.id, x.reveal]] : []))));
    } catch (err) {
      if (err instanceof ApiError && err.code === "ATTEMPT_CLOSED") navigate(`/app/results/${id}`, { replace: true });
      else toast("danger", describeError(err, t));
    }
  }, [id, sync, navigate, toast, t]);

  // Errors that retrying cannot fix are handled once, here.
  const handled = useRef(new Set<string>());
  useEffect(() => {
    for (const [qid, failure] of failedEntries) {
      if (failure.retryable || !(failure.error instanceof ApiError)) continue;
      const key = `${qid}:${failure.error.code}`;
      if (handled.current.has(key)) continue;
      handled.current.add(key);
      if (failure.error.code === "TIME_EXPIRED") setExpired(true);
      else if (failure.error.code === "ATTEMPT_CLOSED") navigate(`/app/results/${id}`, { replace: true });
      else if (failure.error.code === "ANSWER_LOCKED") void resyncFromServer();
    }
  });

  // Re-entrancy guard: a double click or a timer firing during a click must send one request.
  const submittingRef = useRef(false);
  const submit = useCallback(
    async (force = false) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      try {
        // 1. Wait for the saves in flight and retry the failed ones with the latest choices.
        const flushed = await sync.flush();
        // Time is up: the server refuses late saves anyway, so go on and let it grade what it has.
        // Otherwise an unsaved answer must stop the submission rather than silently become "unanswered".
        if (!flushed.ok && !force) throw new SaveIncompleteError(flushed.unsaved);

        // 2. Submit. The server grades its own stored answers; `expectedAnswers` only lets it refuse
        //    to grade when what it stored differs from what the student saw.
        const send = () =>
          post<ExamResults>(`/exams/${id}/submit`, force ? {} : { expectedAnswers: sync.persistedAnswers() });
        let res: ExamResults;
        try {
          res = await send();
        } catch (err) {
          if (!isOutOfSync(err)) throw err;
          // The server holds other answers than the student chose: send the latest choices again, once.
          sync.markUnsynced(outOfSyncQuestionIds(err));
          const again = await sync.flush();
          if (!again.ok) throw new SaveIncompleteError(again.unsaved);
          res = await send();
        }

        void qc.invalidateQueries();
        // Only now, with the server's confirmation, does the student leave the exam.
        navigate(`/app/results/${id}`, { replace: true, state: { newAchievements: res.newAchievements ?? [] } });
      } catch (err) {
        if (err instanceof ApiError && err.code === "ATTEMPT_CLOSED") {
          navigate(`/app/results/${id}`, { replace: true }); // already submitted (other tab or earlier try)
          return;
        }
        setSubmitError(
          err instanceof SaveIncompleteError || isOutOfSync(err)
            ? t("Some answers could not be saved, so your exam was not submitted. Check your connection and try again.")
            : describeError(err, t),
        );
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [id, navigate, qc, t, sync],
  );

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (savingCount + failedEntries.length > 0) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [savingCount, failedEntries.length]);

  // Time is up: the server grades what it has stored.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if ((remaining === 0 || expired) && !autoSubmitted.current) {
      autoSubmitted.current = true;
      setExpired(true);
      void submit(true);
    }
  }, [remaining, expired, submit]);

  // --------------------------------------------------------- interactions
  const revealed = reveals[q.id];
  const isSaving = saving.has(q.id);
  const failure = failed[q.id];
  // IMMEDIATE mode: one answer per question. It is locked once graded, and while the request is in flight.
  const locked = immediate && (Boolean(revealed) || isSaving);
  const selectedId = answers[q.id] ?? null;

  const choose = (optionId: string) => {
    if (locked || expired || submitting) return;
    if (immediate) {
      // Sent right away: the server grades it and the result is shown when it answers.
      setAnswers((a) => ({ ...a, [q.id]: optionId }));
      void sync.select(q.id, optionId, { timeSpentSeconds: Math.round((Date.now() - shownAt.current) / 1000) });
      return;
    }
    // After submission: the choice can be changed (or cleared by clicking it again) until the exam is submitted.
    const next = sync.desiredOf(q.id) === optionId ? null : optionId;
    setAnswers((a) => ({ ...a, [q.id]: next }));
    void sync.select(q.id, next);
  };

  /** Leaving keeps the saved answers: first make sure every selected answer is saved. */
  const leave = async () => {
    setLeaving(true);
    const flushed = await sync.flush();
    setLeaving(false);
    if (!flushed.ok) {
      toast("danger", t("Some answers are not saved yet. Check your connection before leaving."));
      return;
    }
    navigate("/app");
  };

  const toggleFlag = () =>
    setFlagged((cur) => {
      const next = new Set(cur);
      if (!next.delete(q.id)) next.add(q.id);
      try {
        sessionStorage.setItem(`qcm.flag.${id}`, JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });

  const toggleCross = (optionId: string) =>
    setCrossed((c) => {
      const cur = new Set(c[q.id] ?? []);
      if (!cur.delete(optionId)) cur.add(optionId);
      return { ...c, [q.id]: [...cur] };
    });

  const toggleBookmark = async () => {
    const on = bookmarked.has(q.id);
    try {
      if (on) await del(`/bookmarks/${q.id}`);
      else await post("/bookmarks", { questionId: q.id });
      setBookmarked((cur) => {
        const next = new Set(cur);
        if (on) next.delete(q.id);
        else next.add(q.id);
        return next;
      });
      toast("success", on ? t("Bookmark removed") : t("Question saved to bookmarks"));
    } catch (err) {
      toast("danger", describeError(err, t));
    }
  };

  const go = (i: number) => {
    setIndex(Math.max(0, Math.min(total - 1, i)));
    setNavOpen(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input,textarea,select,dialog") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "ArrowLeft") go(index - 1);
      else if (/^[1-9]$/.test(e.key)) {
        const opt = q.options[Number(e.key) - 1];
        if (opt) choose(opt.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const answeredCount = useMemo(() => questions.filter((x) => answers[x.id]).length, [questions, answers]);
  const unanswered = total - answeredCount;
  const categories = [...new Set(questions.map((x) => x.category.name))];
  const title = view.adaptive
    ? t("Adaptive session")
    : categories.length === 1
      ? categories[0]!
      : t("Mixed questions");
  const lowTime = remaining !== null && remaining <= 300;

  // ---------------------------------------------------------------- render
  return (
    <div className="flex min-h-screen flex-col gap-3 bg-surface-2/60 p-3 sm:p-5 lg:h-screen">
      <p className="sr-only" aria-live="assertive">{announce}</p>

      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-surface px-4 py-3 shadow-card sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-lg font-extrabold sm:text-xl">{title}</h1>
          <Menu
            label={t("About this exam")}
            align="left"
            trigger={<span className="p-1.5 text-muted"><Info className="h-[18px] w-[18px]" /></span>}
          >
            {() => (
              <dl className="w-64 space-y-2 px-3 py-2 text-sm">
                {[
                  [t("Mode"), attempt.mode === "EXAM" ? t("Examination") : t("Practice")],
                  [t("Correction"), immediate ? t("After each answer") : t("After submission")],
                  [t("Questions"), String(total)],
                  [t("Time limit"), attempt.timeLimitSeconds ? `${Math.round(attempt.timeLimitSeconds / 60)} min` : t("None")],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4"><dt className="text-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>
                ))}
              </dl>
            )}
          </Menu>
        </div>

        {remaining !== null && (
          <div
            className={cn(
              "mx-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold tabular",
              remaining <= 60 ? "bg-danger-soft text-danger" : lowTime ? "bg-warn-soft text-warn" : "bg-surface-2",
            )}
            role="timer"
            aria-label={t("Time remaining")}
          >
            <span>{showTimer ? formatClock(remaining) : "••:••"}</span>
            <button onClick={() => setShowTimer((s) => !s)} aria-label={showTimer ? t("Hide timer") : t("Show timer")} className="text-muted hover:text-ink">
              {showTimer ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            </button>
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          <Button variant="secondary" size="icon" onClick={() => void toggleBookmark()} aria-label={bookmarked.has(q.id) ? t("Remove bookmark") : t("Save question")} aria-pressed={bookmarked.has(q.id)}>
            {bookmarked.has(q.id) ? <BookmarkCheck className="h-[18px] w-[18px] text-accent" /> : <Bookmark className="h-[18px] w-[18px]" />}
          </Button>
          <Button size="md" onClick={() => setSubmitOpen(true)} className="hidden sm:inline-flex">{t("Submit exam")}</Button>
          <Button variant="secondary" size="icon" onClick={() => setLeaveOpen(true)} aria-label={t("Leave and resume later")}>
            <LogOut className="h-[18px] w-[18px] text-danger" />
          </Button>
        </div>
      </header>

      {(retryableFailedCount > 0) && (
        <Notice tone="danger">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2"><WifiOff className="h-4 w-4" />{t("{n} answers are not saved yet. Check your connection.", { n: retryableFailedCount })}</span>
            <Button size="sm" variant="secondary" onClick={retryFailed}>{t("Retry now")}</Button>
          </div>
        </Notice>
      )}

      {/* Main card */}
      <main className="grid min-h-0 flex-1 overflow-hidden rounded-lg bg-surface shadow-card lg:grid-cols-2">
        <section className="overflow-y-auto border-b border-line p-5 sm:p-8 lg:border-b-0 lg:border-r" aria-labelledby="q-heading">
          <ProgressBar value={(answeredCount / total) * 100} label={t("Answered questions")} className="mb-5 h-1.5" />
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded bg-surface-2 px-2 py-0.5 font-semibold text-muted">{q.category.name} · {q.subcategory.name}</span>
            <DifficultyBadge difficulty={q.difficulty} />
          </div>
          <h2 id="q-heading" className="text-xl font-bold leading-snug">{t("Question {n}", { n: q.number })}</h2>
          <p className="mt-3 whitespace-pre-wrap text-[1.05rem] leading-relaxed">{q.text}</p>
          {q.recommendation && (
            <div className="mt-6 flex gap-2.5 rounded-md bg-accent-soft px-3.5 py-3 text-sm">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
              <p><span className="font-bold text-accent">{t("Why this question?")}</span> {q.recommendation.reason.text}</p>
            </div>
          )}
        </section>

        <section className="flex min-h-0 flex-col overflow-y-auto p-5 sm:p-8">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line pb-4 text-sm font-semibold">
            <button onClick={toggleFlag} aria-pressed={flagged.has(q.id)} className={cn("flex items-center gap-2 rounded px-1 py-1", flagged.has(q.id) ? "text-danger" : "text-muted hover:text-ink")}>
              <Flag className="h-4 w-4" aria-hidden />{flagged.has(q.id) ? t("Marked for review") : t("Mark for review")}
            </button>
            <button onClick={() => setCrossMode((c) => !c)} aria-pressed={crossMode} className={cn("flex items-center gap-2 rounded px-1 py-1", crossMode ? "text-accent" : "text-muted hover:text-ink")}>
              <Strikethrough className="h-4 w-4" aria-hidden />{crossMode ? t("Cross-out on") : t("Enable cross-out")}
            </button>
          </div>

          <h3 className="mt-6 text-xl font-bold" id="options-heading">{t("Select the right option")}</h3>
          <div role="radiogroup" aria-labelledby="options-heading" className="mt-4 space-y-3">
            {q.options.map((o, i) => {
              const isSel = selectedId === o.id;
              const isCorrect = revealed?.correctOptionId === o.id;
              const isWrong = revealed && isSel && !revealed.correct;
              const struck = (crossed[q.id] ?? []).includes(o.id);
              return (
                <div key={o.id} className="flex items-stretch gap-2">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isSel}
                    aria-disabled={locked}
                    onClick={() => choose(o.id)}
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-4 rounded-lg border px-4 py-3.5 text-left transition-colors",
                      !revealed && (isSel ? "border-accent bg-accent-soft" : "border-line bg-surface-2/50 hover:border-muted/60"),
                      revealed && isCorrect && "border-success bg-success-soft",
                      isWrong && "border-danger bg-danger-soft",
                      revealed && !isCorrect && !isWrong && "border-line opacity-70",
                      locked ? "cursor-default" : "cursor-pointer",
                    )}
                  >
                    <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2", isSel ? "border-accent" : "border-muted/50", isCorrect && revealed && "border-success", isWrong && "border-danger")}>
                      {revealed && isCorrect ? <CheckCircle2 className="h-5 w-5 text-success" /> : isWrong ? <XCircle className="h-5 w-5 text-danger" /> : isSel ? <span className="h-2.5 w-2.5 rounded-full bg-accent" /> : null}
                    </span>
                    <span className={cn("min-w-0 flex-1 whitespace-pre-wrap break-words text-[0.95rem]", struck && "text-muted line-through")}>{o.text}</span>
                    <kbd className="hidden text-xs text-muted/70 sm:block">{i + 1}</kbd>
                  </button>
                  {crossMode && !locked && (
                    <button onClick={() => toggleCross(o.id)} aria-pressed={struck} aria-label={t("Cross out option {n}", { n: i + 1 })} className={cn("rounded-lg border px-3", struck ? "border-accent text-accent" : "border-line text-muted")}>
                      <Strikethrough className="h-4 w-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {immediate && isSaving && !revealed && (
            <p className="mt-5 text-sm font-medium text-muted" role="status">{t("Saving…")}</p>
          )}

          {revealed && (
            <div className={cn("pop-in mt-5 rounded-lg border px-4 py-3.5 text-sm", revealed.correct ? "border-success/40 bg-success-soft" : "border-danger/40 bg-danger-soft")} role="status">
              <p className="font-bold">{revealed.correct ? t("Correct") : t("Incorrect")}</p>
              {revealed.explanation && <p className="mt-1 whitespace-pre-wrap leading-relaxed">{revealed.explanation}</p>}
              {!revealed.correct && <p className="mt-2 text-xs text-muted">{t("This question was added to your mistakes notebook.")}</p>}
            </div>
          )}

          {failure && !isSaving && (
            <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-sm font-medium text-danger">
              <span>{failure.retryable ? t("This answer is not saved yet.") : describeError(failure.error, t)}</span>
              {failure.retryable && <Button size="sm" variant="secondary" onClick={retryFailed}>{t("Retry now")}</Button>}
            </div>
          )}
        </section>
      </main>

      {/* Bottom bar */}
      <footer className="relative flex items-center justify-between gap-3">
        <div className="hidden w-24 text-xs text-muted sm:block" aria-live="polite">
          {savingCount > 0 ? t("Saving…") : failedEntries.length > 0 ? "" : t("All changes saved")}
        </div>
        <div className="relative mx-auto sm:mx-0">
          <button
            onClick={() => setNavOpen((o) => !o)}
            aria-expanded={navOpen}
            aria-haspopup="dialog"
            className="flex items-center gap-2 rounded-full bg-surface px-5 py-3 text-sm font-bold shadow-card hover:bg-surface-2"
          >
            {t("Question {n} of {total}", { n: index + 1, total })}
            <ChevronDown className={cn("h-4 w-4 transition-transform", navOpen && "rotate-180")} aria-hidden />
          </button>
          {navOpen && (
            <div role="dialog" aria-label={t("Question navigator")} className="absolute bottom-full left-1/2 z-20 mb-2 w-[min(22rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg border border-line bg-surface p-4 shadow-pop">
              <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
                {questions.map((x, i) => {
                  const r = reveals[x.id];
                  const done = Boolean(answers[x.id]);
                  return (
                    <button
                      key={x.id}
                      onClick={() => go(i)}
                      aria-label={`${t("Question {n}", { n: i + 1 })}, ${done ? t("answered") : t("unanswered")}${flagged.has(x.id) ? `, ${t("marked for review")}` : ""}`}
                      aria-current={i === index}
                      className={cn(
                        "relative h-9 rounded-md border text-sm font-semibold tabular",
                        i === index && "ring-2 ring-accent ring-offset-1 ring-offset-surface",
                        r ? (r.correct ? "border-success bg-success-soft text-success" : "border-danger bg-danger-soft text-danger") : done ? "border-accent bg-accent text-white" : "border-line text-muted",
                        failed[x.id] && "border-danger ring-1 ring-danger",
                      )}
                    >
                      {i + 1}
                      {flagged.has(x.id) && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-danger" />}
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-muted">{t("{a} answered · {u} left", { a: answeredCount, u: unanswered })}</p>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="lg" disabled={index === 0} onClick={() => go(index - 1)}>{t("Back")}</Button>
          {index === total - 1 ? (
            <Button size="lg" onClick={() => setSubmitOpen(true)}>{t("Submit exam")}</Button>
          ) : (
            <Button size="lg" onClick={() => go(index + 1)}>{t("Next")}</Button>
          )}
        </div>
      </footer>

      {/* Submit confirmation */}
      <Dialog
        open={submitOpen && !expired}
        onClose={() => !submitting && setSubmitOpen(false)}
        title={t("Submit your exam?")}
        description={t("You cannot change your answers after submitting.")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setSubmitOpen(false)} disabled={submitting}>{t("Keep working")}</Button>
            <Button loading={submitting} onClick={() => void submit()}>{submitError ? t("Try again") : t("Submit and see results")}</Button>
          </>
        }
      >
        <ul className="space-y-1.5 text-sm">
          <li>{t("{a} of {t} questions answered", { a: answeredCount, t: total })}</li>
          {answeredCount === 0 ? (
            <li className="font-semibold text-danger">{t("You have not answered any question. Your score will be 0/20.")}</li>
          ) : (
            unanswered > 0 && <li className="font-semibold text-warn">{t("{n} unanswered questions count as wrong.", { n: unanswered })}</li>
          )}
          {flagged.size > 0 && <li>{t("{n} questions marked for review.", { n: flagged.size })}</li>}
        </ul>
        {unanswered > 0 && (
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => { setSubmitOpen(false); go(questions.findIndex((x) => !answers[x.id])); }}>
            {t("Go to first unanswered question")}
          </Button>
        )}
        {submitError && (
          <div className="mt-4">
            <Notice tone="danger">{submitError} {t("Your answers are kept. You can try again.")}</Notice>
          </div>
        )}
      </Dialog>

      {/* Leave */}
      <Dialog
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        title={t("Leave this exam?")}
        description={t("Your saved answers are kept. You can resume from your overview until you submit.")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setLeaveOpen(false)}>{t("Stay")}</Button>
            <Button variant="danger" loading={leaving} onClick={() => void leave()}>{t("Leave exam")}</Button>
          </>
        }
      >
        {attempt.timeLimitSeconds && <Notice tone="warn">{t("The timer keeps running while you are away.")}</Notice>}
      </Dialog>

      {/* Time expired */}
      <Dialog open={expired} onClose={() => undefined} title={t("Time is up")} description={t("Your exam is being submitted with the answers already saved.")}>
        {submitError ? (
          <div className="space-y-3">
            <Notice tone="danger">{submitError}</Notice>
            <Button onClick={() => void submit(true)} loading={submitting}>{t("Try submitting again")}</Button>
          </div>
        ) : (
          <p className="text-sm text-muted" role="status">{t("Please wait…")}</p>
        )}
      </Dialog>
    </div>
  );
}

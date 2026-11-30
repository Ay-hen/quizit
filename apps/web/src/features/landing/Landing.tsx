import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, BarChart3, Brain, CalendarClock, CheckCircle2, ChevronDown, Compass, Languages, ListX, Menu, Sparkles, Timer, X,
} from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { CategorySummary, PublicStats } from "../../lib/types";
import { ButtonLink, Skeleton } from "../../components/ui";
import { Logo } from "../../components/layout/Logo";
import { CategoryIcon } from "../../components/CategoryIcon";
import { useAuth } from "../auth/AuthProvider";
import { cn } from "../../lib/utils";

function Header() {
  const { t, locale, setLocale } = useI18n();
  const { status } = useAuth();
  const [open, setOpen] = useState(false);
  const links = [
    { href: "#categories", label: t("Exams") },
    { href: "#how", label: t("How it works") },
    { href: "#adaptive", label: t("Adaptive learning") },
    { href: "#faq", label: "FAQ" },
  ];
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Logo />
        <nav aria-label={t("Main navigation")} className="ml-4 hidden items-center gap-6 md:flex">
          {links.map((l) => (
            <a key={l.href} href={l.href} className="text-sm font-semibold text-muted hover:text-ink">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={() => setLocale(locale === "fr" ? "en" : "fr")}
            aria-label={locale === "fr" ? "Switch to English" : "Passer en français"}
            className="rounded-md px-2.5 py-2 text-sm font-bold uppercase text-muted hover:bg-surface-2 hover:text-ink"
          >
            {locale === "fr" ? "en" : "fr"}
          </button>
          {status === "authed" ? (
            <ButtonLink to="/app" size="sm">{t("Open my space")}</ButtonLink>
          ) : (
            <>
              <ButtonLink to="/login" variant="ghost" size="sm" className="hidden sm:inline-flex">{t("Log in")}</ButtonLink>
              <ButtonLink to="/register" size="sm">{t("Create account")}</ButtonLink>
            </>
          )}
          <button aria-label={t("Open menu")} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="rounded-md p-2 hover:bg-surface-2 md:hidden">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>
      {open && (
        <nav className="border-t border-line px-4 py-3 md:hidden" aria-label={t("Main navigation")}>
          {links.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="block rounded-md px-3 py-3 text-sm font-semibold hover:bg-surface-2">
              {l.label}
            </a>
          ))}
        </nav>
      )}
    </header>
  );
}

/** Illustrative sample of the "why this question" explanation, labelled as such. */
function ReasonPreview() {
  const { t } = useI18n();
  const options = ["INNER JOIN", "LEFT JOIN", "CROSS JOIN", "FULL OUTER JOIN"];
  return (
    <div className="relative">
      <div className="rounded-lg border border-line bg-surface p-5 shadow-pop">
        <div className="mb-4 flex items-start gap-3 rounded-md bg-accent-soft px-3.5 py-3">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <div>
            <p className="text-sm font-bold text-accent">{t("Why this question?")}</p>
            <p className="text-sm text-ink">{t("Recommended because you frequently struggle with joins.")}</p>
          </div>
        </div>
        <p className="text-[0.95rem] font-semibold leading-snug">
          {t("Which join keeps every row of the left table, even without a match on the right?")}
        </p>
        <ul className="mt-4 space-y-2" aria-hidden>
          {options.map((o, i) => (
            <li key={o} className={cn("flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm", i === 1 ? "border-accent bg-accent-soft/60" : "border-line")}>
              <span className={cn("h-4 w-4 rounded-full border-2", i === 1 ? "border-accent bg-accent" : "border-line")} />
              {o}
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-3 text-center text-xs text-muted">{t("Illustration of the interface")}</p>
    </div>
  );
}

function Hero({ stats }: { stats?: PublicStats }) {
  const { t } = useI18n();
  const { status } = useAuth();
  return (
    <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pb-24 lg:pt-20">
      <div>
        <h1 className="text-4xl font-extrabold leading-[1.1] sm:text-5xl">
          {t("Prepare your concours with questions chosen for what you don't know yet.")}
        </h1>
        <p className="mt-5 max-w-xl text-lg text-muted">
          {t("QuizIT tracks every answer, finds your weak topics and brings them back at the right time, so each session moves your score.")}
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <ButtonLink to={status === "authed" ? "/app/practice" : "/register"} size="lg">
            {t("Start practicing")}
          </ButtonLink>
          <ButtonLink to={status === "authed" ? "/app/exams" : "/login"} variant="secondary" size="lg">
            {t("Explore exams")}
          </ButtonLink>
        </div>
        <dl className="mt-10 flex flex-wrap gap-x-10 gap-y-4">
          {[
            [stats?.questions, t("questions")],
            [stats?.exams, t("exam templates")],
            [stats?.categories, t("categories")],
          ].map(([value, label]) => (
            <div key={String(label)}>
              <dt className="sr-only">{label}</dt>
              <dd className="tabular text-2xl font-extrabold">
                {value === undefined ? <Skeleton className="h-8 w-16" /> : (value as number).toLocaleString()}
                <span className="ml-1.5 text-sm font-semibold text-muted">{label}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <ReasonPreview />
    </section>
  );
}

function Categories({ items, loading }: { items?: CategorySummary[]; loading: boolean }) {
  const { t } = useI18n();
  return (
    <section id="categories" className="border-t border-line bg-surface py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <h2 className="text-3xl font-extrabold">{t("Exam categories")}</h2>
        <p className="mt-2 max-w-xl text-muted">{t("Pick a subject, then practice by topic or take a full simulated exam.")}</p>
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {loading
            ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)
            : items?.map((c) => (
                <Link
                  key={c.id}
                  to={`/app/exams/${c.slug}`}
                  className="group flex gap-4 rounded-lg border border-line bg-bg p-4 transition-colors hover:border-accent"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                    <CategoryIcon name={c.icon} className="h-5 w-5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-bold">{c.name}</span>
                    <span className="line-clamp-2 text-sm text-muted">{c.description}</span>
                    <span className="mt-1.5 block text-xs font-semibold text-muted">
                      {t("{n} questions", { n: c.questionCount })}
                    </span>
                  </span>
                </Link>
              ))}
        </div>
      </div>
    </section>
  );
}

function How() {
  const { t } = useI18n();
  const steps = [
    { icon: Compass, title: t("Choose what to work on"), text: t("Browse categories and exam templates, or let the platform decide.") },
    { icon: Timer, title: t("Practice or sit an exam"), text: t("Instant correction to learn, or a timed exam with the result at the end.") },
    { icon: BarChart3, title: t("See where you stand"), text: t("Your score out of 20, mastery per topic and every explanation.") },
    { icon: CalendarClock, title: t("Come back at the right time"), text: t("Weak and fading topics return in your Smart Feed and Revision Center.") },
  ];
  return (
    <section id="how" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
      <h2 className="text-3xl font-extrabold">{t("How it works")}</h2>
      <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="rounded-lg border border-line bg-surface p-5">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-fg">
              <s.icon className="h-[18px] w-[18px]" aria-hidden />
            </span>
            <h3 className="mt-4 font-bold">
              <span className="sr-only">{i + 1}. </span>
              {s.title}
            </h3>
            <p className="mt-1.5 text-sm text-muted">{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Adaptive() {
  const { t } = useI18n();
  const factors = [
    [t("Weakness"), t("Topics where your mastery is low come first.")],
    [t("Revision timing"), t("Spaced repetition brings a topic back just before you forget it.")],
    [t("Novelty"), t("Questions and concepts you have not met yet.")],
    [t("Exam relevance"), t("Subjects weighted by how often they matter in concours.")],
  ];
  return (
    <section id="adaptive" className="border-y border-line bg-primary py-16 text-primary-fg">
      <div className="mx-auto grid max-w-6xl gap-12 px-4 sm:px-6 lg:grid-cols-2">
        <div>
          <h2 className="text-3xl font-extrabold">{t("A learning engine that explains itself")}</h2>
          <p className="mt-4 max-w-lg opacity-85">
            {t("Every recommended question comes with a reason. No black box: you see why it was picked, and what it will improve.")}
          </p>
          <ul className="mt-6 space-y-2.5 text-sm">
            {[
              t("Mastery estimated per category, subject and topic"),
              t("Difficulty rises as you improve and eases when you struggle"),
              t("Every graded answer counts once, so your statistics stay honest"),
            ].map((x) => (
              <li key={x} className="flex gap-2.5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{x}</li>
            ))}
          </ul>
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          {factors.map(([title, text]) => (
            <div key={title} className="rounded-lg bg-white/10 p-4">
              <dt className="font-bold">{title}</dt>
              <dd className="mt-1 text-sm opacity-80">{text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Features() {
  const { t } = useI18n();
  const items = [
    { icon: Sparkles, title: t("Smart Feed"), text: t("Personalised questions grouped by weak topics, revision and new material.") },
    { icon: ListX, title: t("Mistakes notebook"), text: t("Every wrong answer is saved until you get it right.") },
    { icon: Brain, title: t("Mastery tracking"), text: t("See strong and weak topics, with charts you can filter by period.") },
    { icon: Languages, title: t("French and English"), text: t("Switch the language of the interface and of the questions at any time.") },
  ];
  return (
    <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
      <h2 className="text-3xl font-extrabold">{t("Built for steady progress")}</h2>
      <div className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">
        {items.map((f) => (
          <div key={f.title} className="flex gap-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
              <f.icon className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h3 className="font-bold">{f.title}</h3>
              <p className="mt-1 text-sm text-muted">{f.text}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Faq() {
  const { t } = useI18n();
  const items = [
    [t("Do I need an account?"), t("You can try everything with the demo account: it is temporary, its profile is read-only and it is deleted after 24 hours. Create an account to keep your progress.")],
    [t("What is the difference between practice and exam mode?"), t("Practice corrects each answer immediately and shows the explanation. Exam mode lets you change answers and reveals the correction only after you submit.")],
    [t("How is my score calculated?"), t("Score out of 20 = correct answers divided by total questions, times 20. Unanswered questions count as wrong.")],
    [t("How does the platform choose my questions?"), t("It estimates your mastery per topic from graded answers, then ranks questions by weakness, revision timing, novelty and exam relevance.")],
    [t("Can I use it in French and in English?"), t("Yes. The interface and the questions are available in both languages.")],
  ];
  return (
    <section id="faq" className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <h2 className="text-3xl font-extrabold">FAQ</h2>
      <div className="mt-6 divide-y divide-line border-y border-line">
        {items.map(([q, a]) => (
          <details key={q} className="group py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
              {q}
              <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mt-2 text-sm text-muted">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Landing() {
  const { t } = useI18n();
  const { locale } = useI18n();
  const stats = useApiQuery<PublicStats>("/stats/public");
  const cats = useApiQuery<{ items: CategorySummary[] }>("/categories", { locale });
  return (
    <div>
      <Header />
      <main>
        <Hero stats={stats.data} />
        {(cats.isLoading || (cats.data?.items.length ?? 0) > 0) && <Categories items={cats.data?.items} loading={cats.isLoading} />}
        <How />
        <Adaptive />
        <Features />
        <Faq />
        <section className="border-t border-line bg-surface py-14 text-center">
          <h2 className="text-2xl font-extrabold">{t("Your next session starts with one question.")}</h2>
          <div className="mt-6 flex justify-center gap-3">
            <ButtonLink to="/register" size="lg">{t("Start practicing")} <ArrowRight className="h-4 w-4" aria-hidden /></ButtonLink>
          </div>
        </section>
      </main>
      <footer className="border-t border-line px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 text-sm text-muted">
          <Logo />
          <p>© {new Date().getFullYear()} QuizIT</p>
        </div>
      </footer>
    </div>
  );
}
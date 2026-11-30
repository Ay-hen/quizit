import { Lock } from "lucide-react";
import { CategoryIcon } from "../../components/CategoryIcon";
import { Badge, Card, ErrorState, PageHeader, PageSkeleton, ProgressBar, SectionTitle } from "../../components/ui";
import { describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { Achievement } from "../../lib/types";
import { cn, formatDate } from "../../lib/utils";

const DAY = 86_400_000;

function Tile({ a }: { a: Achievement }) {
  const t = useT();
  const locale = useLocale();
  const isNew = a.unlockedAt !== null && Date.now() - Date.parse(a.unlockedAt) < DAY;
  return (
    <Card className={cn("p-5", a.unlocked && "border-accent/30", isNew && "pop-in")}>
      <div className="flex items-start gap-4">
        <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-lg", a.unlocked ? "bg-accent text-white" : "bg-surface-2 text-muted")}>
          {a.unlocked ? <CategoryIcon name={a.icon} className="h-6 w-6" /> : <Lock className="h-5 w-5" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold">{a.name}</h3>
            {isNew && <Badge tone="accent">{t("New")}</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-muted">{a.description}</p>
          {a.unlocked && a.unlockedAt ? (
            <p className="mt-3 text-xs font-semibold text-success">{t("Unlocked {d}", { d: formatDate(a.unlockedAt, locale) })}</p>
          ) : (
            <div className="mt-3">
              <div className="mb-1 flex justify-between text-xs text-muted"><span>{t("Progress")}</span><span className="tabular">{a.progress.toLocaleString(locale)} / {a.threshold.toLocaleString(locale)}</span></div>
              <ProgressBar value={(a.progress / a.threshold) * 100} label={a.name} />
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

export function Achievements() {
  const t = useT();
  const locale = useLocale();
  const { data, error, isLoading, refetch } = useApiQuery<{ items: Achievement[] }>("/achievements", { locale });
  if (isLoading) return <PageSkeleton rows={2} />;
  if (error || !data) return <ErrorState message={describeError(error, t)} onRetry={() => void refetch()} />;
  const unlocked = data.items.filter((a) => a.unlocked);
  const locked = data.items.filter((a) => !a.unlocked).sort((a, b) => b.progress / b.threshold - a.progress / a.threshold);
  return (
    <div>
      <PageHeader title={t("Achievements")} description={t("{u} of {n} unlocked. Achievements are awarded when you submit an exam.", { u: unlocked.length, n: data.items.length })} />
      {unlocked.length > 0 && (
        <section className="mb-8">
          <SectionTitle title={t("Unlocked")} />
          <div className="grid gap-3 md:grid-cols-2">{unlocked.map((a) => <Tile key={a.code} a={a} />)}</div>
        </section>
      )}
      <section>
        <SectionTitle title={t("Still to unlock")} hint={unlocked.length === 0 ? t("Finish an exam to start earning achievements.") : undefined} />
        {locked.length === 0 ? <p className="text-sm text-muted">{t("You unlocked everything. Impressive.")}</p> : <div className="grid gap-3 md:grid-cols-2">{locked.map((a) => <Tile key={a.code} a={a} />)}</div>}
      </section>
    </div>
  );
}

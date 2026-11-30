import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Search, Trash2 } from "lucide-react";
import { CategoryFilters, type FilterValue } from "../../components/Filters";
import { Button, ButtonLink, Card, DifficultyBadge, EmptyState, ErrorState, Input, PageHeader, PageSkeleton, Pagination, useToast } from "../../components/ui";
import { del, describeError } from "../../lib/api";
import { useLocale, useT } from "../../lib/i18n";
import { useApiQuery } from "../../lib/queries";
import type { BookmarkItem, Page } from "../../lib/types";
import { cn, formatDate } from "../../lib/utils";

export function Bookmarks() {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const qc = useQueryClient();
  const [filters, setFilters] = useState<FilterValue>({ category: "", subcategory: "" });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const { data, error, isLoading, isFetching, refetch } = useApiQuery<Page<BookmarkItem>>(
    "/bookmarks",
    { locale, page, pageSize: 10, category: filters.category || undefined, subcategory: filters.subcategory || undefined },
    { keepPrevious: true, staleTime: 0 },
  );

  const remove = useMutation({
    mutationFn: (id: string) => del(`/bookmarks/${id}`),
    onSuccess: async () => {
      toast("success", t("Bookmark removed"));
      await qc.invalidateQueries({ queryKey: ["/bookmarks"] });
      void qc.invalidateQueries({ queryKey: ["/progress"] });
      // Removing the last item of a page would leave an empty page behind.
      if (data && data.items.length === 1 && page > 1) setPage(page - 1);
    },
    onError: (e) => toast("danger", describeError(e, t)),
  });

  // The endpoint has no text search: this filters the questions of the current page.
  const needle = search.trim().toLowerCase();
  const items = useMemo(
    () => (data?.items ?? []).filter((b) => !needle || b.text.toLowerCase().includes(needle) || b.tags.some((x) => x.includes(needle))),
    [data, needle],
  );

  return (
    <div>
      <PageHeader title="Bookmarks" description={t("Questions you saved to come back to.")} />
      <Card className="mb-6 space-y-4 p-4">
        <CategoryFilters value={filters} onChange={(v) => { setFilters(v); setPage(1); }} />
        <label className="relative block sm:max-w-sm">
          <span className="sr-only">{t("Search in this page")}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Search in this page")} className="pl-9" />
        </label>
      </Card>

      {isLoading ? <PageSkeleton rows={2} /> : error || !data ? (
        <ErrorState message={describeError(error, t)} onRetry={() => void refetch()} />
      ) : data.total === 0 ? (
        <EmptyState icon={<Bookmark className="h-6 w-6" />} title={filters.category ? t("No bookmark in this category") : t("No bookmarks yet")} description={t("Use the bookmark button during an exam or in the results to save a question.")} action={<ButtonLink to="/app/practice">{t("Start practicing")}</ButtonLink>} />
      ) : (
        <div className={cn("space-y-3 transition-opacity", isFetching && "opacity-60")}>
          <p className="text-sm text-muted">{t("{n} saved questions", { n: data.total })}</p>
          {items.length === 0 ? <p className="py-8 text-center text-sm text-muted">{t("No saved question on this page matches your search.")}</p> : items.map((b) => (
            <Card key={b.id} className="flex items-start gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted">{b.category.name} · {b.subcategory.name}</span>
                  <DifficultyBadge difficulty={b.difficulty} />
                  <span className="text-muted">{t("Saved {d}", { d: formatDate(b.bookmarkedAt, locale) })}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap font-semibold leading-snug">{b.text}</p>
                <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                  {b.options.map((o) => <li key={o.id} className="truncate rounded border border-line px-3 py-1.5 text-sm text-muted" title={o.text}>{o.text}</li>)}
                </ul>
              </div>
              <Button variant="ghost" size="icon" aria-label={t("Remove bookmark")} loading={remove.isPending && remove.variables === b.id} onClick={() => remove.mutate(b.id)}>
                <Trash2 className="h-4 w-4 text-danger" />
              </Button>
            </Card>
          ))}
          <Pagination page={data.page} totalPages={data.totalPages} onChange={setPage} />
        </div>
      )}
    </div>
  );
}

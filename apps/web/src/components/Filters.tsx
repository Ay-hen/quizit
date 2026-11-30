import { Field, Select } from "./ui";
import { useLocale, useT } from "../lib/i18n";
import { useApiQuery } from "../lib/queries";
import type { CategoryDetail, CategorySummary, Difficulty } from "../lib/types";

export type FilterValue = { category: string; subcategory: string; difficulty?: "" | Difficulty };

/** Category, subcategory and (optionally) difficulty selects, fed by the categories endpoints. */
export function CategoryFilters({
  value,
  onChange,
  withDifficulty,
}: {
  value: FilterValue;
  onChange: (v: FilterValue) => void;
  withDifficulty?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const cats = useApiQuery<{ items: CategorySummary[] }>("/categories", { locale }, { staleTime: 5 * 60_000 });
  const detail = useApiQuery<CategoryDetail>(`/categories/${value.category}`, { locale }, { enabled: Boolean(value.category), staleTime: 5 * 60_000 });

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field label={t("Category")}>
        {(p) => (
          <Select {...p} value={value.category} onChange={(e) => onChange({ ...value, category: e.target.value, subcategory: "" })}>
            <option value="">{t("All categories")}</option>
            {cats.data?.items.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </Select>
        )}
      </Field>
      <Field label={t("Subcategory")}>
        {(p) => (
          <Select {...p} value={value.subcategory} disabled={!value.category} onChange={(e) => onChange({ ...value, subcategory: e.target.value })}>
            <option value="">{t("All subcategories")}</option>
            {detail.data?.subcategories.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
          </Select>
        )}
      </Field>
      {withDifficulty && (
        <Field label={t("Difficulty")}>
          {(p) => (
            <Select {...p} value={value.difficulty ?? ""} onChange={(e) => onChange({ ...value, difficulty: e.target.value as FilterValue["difficulty"] })}>
              <option value="">{t("All levels")}</option>
              <option value="easy">{t("Easy")}</option>
              <option value="medium">{t("Medium")}</option>
              <option value="hard">{t("Hard")}</option>
            </Select>
          )}
        </Field>
      )}
    </div>
  );
}

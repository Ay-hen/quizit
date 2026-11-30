import { prisma } from "../config/prisma.js";
import { pickTranslation, type LocaleCode } from "./i18n.js";

export type SubcategoryInfo = {
  subcategorySlug: string;
  subcategoryName: string;
  categoryId: string;
  categorySlug: string;
  categoryName: string;
};

/** subcategoryId -> names, loaded once per request instead of joining on every row. */
export async function loadSubcategoryLookup(
  locale: LocaleCode,
  db: Pick<typeof prisma, "category"> = prisma,
): Promise<Map<string, SubcategoryInfo>> {
  const translations = { where: { locale: { in: [locale, "fr"] as LocaleCode[] } } };
  const categories = await db.category.findMany({
    orderBy: { sortOrder: "asc" },
    include: { translations, subcategories: { include: { translations } } },
  });

  const lookup = new Map<string, SubcategoryInfo>();
  for (const category of categories) {
    const categoryName = pickTranslation(category.translations, locale)?.name ?? category.slug;
    for (const sub of category.subcategories) {
      lookup.set(sub.id, {
        subcategorySlug: sub.slug,
        subcategoryName: pickTranslation(sub.translations, locale)?.name ?? sub.slug,
        categoryId: category.id,
        categorySlug: category.slug,
        categoryName,
      });
    }
  }
  return lookup;
}

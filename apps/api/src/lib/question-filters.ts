import type { Prisma } from "@prisma/client";

/** Category/subcategory slugs to a Prisma filter on Question.subcategory. */
export function subcategoryWhere(
  category?: string,
  subcategory?: string,
): Prisma.SubcategoryWhereInput | undefined {
  if (!category) return undefined;
  return { category: { slug: category }, ...(subcategory ? { slug: subcategory } : {}) };
}

export const subcategoryNeedsCategory = {
  check: (value: { category?: string; subcategory?: string }) =>
    !value.subcategory || Boolean(value.category),
  message: "category is required when subcategory is set",
};

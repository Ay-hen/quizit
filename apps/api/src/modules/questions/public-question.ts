import type { Difficulty, Prisma } from "@prisma/client";
import { fromDbDifficulty } from "../../lib/difficulty.js";
import { pickTranslation, type LocaleCode } from "../../lib/i18n.js";

/**
 * The ONLY way a question is read outside of exam results. It uses an explicit
 * `select` (never `include`) so that `isCorrect` and the explanation are never
 * loaded, and the serializer below builds the response field by field.
 */
export function publicQuestionSelect(locale: LocaleCode) {
  const translations = { where: { locale: { in: [locale, "fr"] as LocaleCode[] } } };
  return {
    id: true,
    code: true,
    difficulty: true,
    tags: true,
    translations: { ...translations, select: { locale: true, text: true } },
    options: {
      orderBy: { position: "asc" as const },
      select: {
        id: true,
        position: true,
        translations: { ...translations, select: { locale: true, text: true } },
      },
    },
    subcategory: {
      select: {
        slug: true,
        translations: { ...translations, select: { locale: true, name: true } },
        category: {
          select: {
            slug: true,
            translations: { ...translations, select: { locale: true, name: true } },
          },
        },
      },
    },
  } satisfies Prisma.QuestionSelect;
}

type NamedTranslations = { locale: string; name: string }[];

export type PublicQuestionRow = {
  id: string;
  code: string;
  difficulty: Difficulty;
  tags: string[];
  translations: { locale: string; text: string }[];
  options: { id: string; position: number; translations: { locale: string; text: string }[] }[];
  subcategory: {
    slug: string;
    translations: NamedTranslations;
    category: { slug: string; translations: NamedTranslations };
  };
};

export function toPublicQuestion(row: PublicQuestionRow, locale: LocaleCode) {
  return {
    id: row.id,
    code: row.code,
    difficulty: fromDbDifficulty(row.difficulty),
    tags: row.tags,
    text: pickTranslation(row.translations, locale)?.text ?? "",
    category: {
      slug: row.subcategory.category.slug,
      name: pickTranslation(row.subcategory.category.translations, locale)?.name ?? "",
    },
    subcategory: {
      slug: row.subcategory.slug,
      name: pickTranslation(row.subcategory.translations, locale)?.name ?? "",
    },
    options: row.options.map((option) => ({
      id: option.id,
      position: option.position,
      text: pickTranslation(option.translations, locale)?.text ?? "",
    })),
  };
}

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { LOCALES } from "@qcm/shared";
import { fingerprintOf } from "../src/lib/fingerprint.js";
import { loadContent } from "./lib/load-content.js";

const prisma = new PrismaClient();

const DIFFICULTY = { easy: "EASY", medium: "MEDIUM", hard: "HARD" } as const;
const SOURCE = { original: "ORIGINAL", past_exam: "PAST_EXAM" } as const;

async function main() {
  const { taxonomy, questions, errors } = await loadContent();

  if (!taxonomy || errors.length > 0) {
    console.error("Content is invalid, nothing was seeded:");
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }

  // ---------------------------------------------------------------- taxonomy
  const subcategoryIds = new Map<string, string>();
  const categoryIds = new Map<string, string>();

  for (const [categoryIndex, cat] of taxonomy.categories.entries()) {
    const category = await prisma.category.upsert({
      where: { slug: cat.slug },
      update: { icon: cat.icon, sortOrder: categoryIndex },
      create: { slug: cat.slug, icon: cat.icon, sortOrder: categoryIndex },
    });
    categoryIds.set(cat.slug, category.id);

    for (const locale of LOCALES) {
      await prisma.categoryTranslation.upsert({
        where: { categoryId_locale: { categoryId: category.id, locale } },
        update: { name: cat.name[locale], description: cat.description[locale] },
        create: {
          categoryId: category.id,
          locale,
          name: cat.name[locale],
          description: cat.description[locale],
        },
      });
    }

    for (const [subIndex, sub] of cat.subcategories.entries()) {
      const subcategory = await prisma.subcategory.upsert({
        where: { categoryId_slug: { categoryId: category.id, slug: sub.slug } },
        update: { sortOrder: subIndex },
        create: { categoryId: category.id, slug: sub.slug, sortOrder: subIndex },
      });
      subcategoryIds.set(`${cat.slug}/${sub.slug}`, subcategory.id);

      for (const locale of LOCALES) {
        await prisma.subcategoryTranslation.upsert({
          where: { subcategoryId_locale: { subcategoryId: subcategory.id, locale } },
          update: { name: sub.name[locale] },
          create: { subcategoryId: subcategory.id, locale, name: sub.name[locale] },
        });
      }
    }
  }
  console.log(
    `Taxonomy: ${taxonomy.categories.length} categories, ${subcategoryIds.size} subcategories`,
  );

  // ------------------------------------------------------------ achievements
  for (const [index, a] of taxonomy.achievements.entries()) {
    const achievement = await prisma.achievement.upsert({
      where: { code: a.code },
      update: { icon: a.icon, metric: a.metric, threshold: a.threshold, sortOrder: index },
      create: {
        code: a.code,
        icon: a.icon,
        metric: a.metric,
        threshold: a.threshold,
        sortOrder: index,
      },
    });
    for (const locale of LOCALES) {
      await prisma.achievementTranslation.upsert({
        where: { achievementId_locale: { achievementId: achievement.id, locale } },
        update: { name: a.name[locale], description: a.description[locale] },
        create: {
          achievementId: achievement.id,
          locale,
          name: a.name[locale],
          description: a.description[locale],
        },
      });
    }
  }
  console.log(`Achievements: ${taxonomy.achievements.length}`);

  // --------------------------------------------------------------- questions
  // Re-seeding is idempotent: questions are matched by code, options by
  // position, so option ids stay stable and existing user answers keep working.
  for (const q of questions) {
    const subcategoryId = subcategoryIds.get(`${q.category}/${q.subcategory}`);
    if (!subcategoryId) throw new Error(`Unknown subcategory for ${q.data.code}`);

    const base = {
      subcategoryId,
      difficulty: DIFFICULTY[q.data.difficulty],
      source: SOURCE[q.data.source.type],
      sourceReference: q.data.source.reference ?? null,
      examYear: q.data.source.year ?? null,
      tags: q.data.tags,
      fingerprint: fingerprintOf(q.data.text.fr),
    };

    await prisma.$transaction(async (tx) => {
      const question = await tx.question.upsert({
        where: { code: q.data.code },
        update: base,
        create: { code: q.data.code, ...base },
      });

      for (const locale of LOCALES) {
        await tx.questionTranslation.upsert({
          where: { questionId_locale: { questionId: question.id, locale } },
          update: { text: q.data.text[locale], explanation: q.data.explanation[locale] },
          create: {
            questionId: question.id,
            locale,
            text: q.data.text[locale],
            explanation: q.data.explanation[locale],
          },
        });
      }

      // Clear first: with the one-correct-option unique index, moving the correct
      // answer must never leave two options marked correct, even briefly.
      await tx.answerOption.updateMany({
        where: { questionId: question.id },
        data: { isCorrect: false },
      });

      for (const [position, option] of q.data.options.entries()) {
        const isCorrect = position === q.data.correct;
        const record = await tx.answerOption.upsert({
          where: { questionId_position: { questionId: question.id, position } },
          update: { isCorrect },
          create: { questionId: question.id, position, isCorrect },
        });
        for (const locale of LOCALES) {
          await tx.answerOptionTranslation.upsert({
            where: { optionId_locale: { optionId: record.id, locale } },
            update: { text: option[locale] },
            create: { optionId: record.id, locale, text: option[locale] },
          });
        }
      }

      await tx.answerOption.deleteMany({
        where: { questionId: question.id, position: { gte: q.data.options.length } },
      });
    });
  }
  console.log(`Questions: ${questions.length}`);

  // ------------------------------------------------------------------- exams
  for (const [index, exam] of taxonomy.exams.entries()) {
    const categoryId = categoryIds.get(exam.category);
    if (!categoryId) throw new Error(`Unknown category for exam ${exam.slug}`);
    const subs = exam.subcategories.map((key) => {
      const id = subcategoryIds.get(key);
      if (!id) throw new Error(`Unknown subcategory ${key} for exam ${exam.slug}`);
      return { id };
    });
    const difficulty = exam.difficulty ? DIFFICULTY[exam.difficulty] : null;

    const record = await prisma.exam.upsert({
      where: { slug: exam.slug },
      update: {
        categoryId,
        questionCount: exam.questionCount,
        difficulty,
        sortOrder: index,
        subcategories: { set: subs },
      },
      create: {
        slug: exam.slug,
        categoryId,
        questionCount: exam.questionCount,
        difficulty,
        sortOrder: index,
        subcategories: { connect: subs },
      },
    });
    for (const locale of LOCALES) {
      await prisma.examTranslation.upsert({
        where: { examId_locale: { examId: record.id, locale } },
        update: { title: exam.title[locale] },
        create: { examId: record.id, locale, title: exam.title[locale] },
      });
    }
  }
  console.log(`Exams: ${taxonomy.exams.length}`);

  // ------------------------------------------------------------------- users
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (adminEmail && adminPassword) {
    if (adminPassword.length < 10) {
      throw new Error("SEED_ADMIN_PASSWORD must be at least 10 characters");
    }
    // The password is only set when the account is created; re-seeding never
    // overwrites a password that was changed later.
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: { role: "ADMIN" },
      create: {
        email: adminEmail,
        name: process.env.SEED_ADMIN_NAME?.trim() || "Admin",
        passwordHash: await bcrypt.hash(adminPassword, 12),
        role: "ADMIN",
        // The operator created this account on purpose: no email round trip needed.
        emailVerifiedAt: new Date(),
      },
    });
    console.log(`Admin user ready: ${adminEmail}`);
  } else {
    console.log("Admin user skipped (set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD)");
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

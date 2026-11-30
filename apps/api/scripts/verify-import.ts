/**
 * Verifies the imported question bank inside PostgreSQL, then runs a real exam
 * through the exam engine (generate, answer, submit) with a throwaway account.
 *
 *   npm run content:verify-db               integrity check + exam smoke test
 *   npm run content:verify-db -- --skip-smoke   integrity check only
 */
import { randomUUID } from "node:crypto";
import { prisma } from "../src/config/prisma.js";
import { AppError } from "../src/lib/errors.js";
import { computeScore } from "../src/modules/exams/exam-scoring.js";
import { generateExam, saveAnswer, submitExam } from "../src/modules/exams/exams.service.js";
import { loadContent } from "./lib/load-content.js";

const failures: string[] = [];
const fail = (message: string) => failures.push(message);
const ok = (message: string) => console.log(`  ok    ${message}`);
const note = (message: string) => console.log(`  note  ${message}`);
const check = (condition: boolean, passed: string, failed: string) =>
  condition ? ok(passed) : fail(failed);

// ------------------------------------------------------------- 1. integrity

async function verifyIntegrity() {
  console.log("\n1. Import integrity (database compared with the content files)");

  const content = await loadContent();
  if (content.errors.length > 0) {
    fail(`content files are invalid (${content.errors.length} errors): run npm run content:validate`);
    return;
  }

  const rows = await prisma.question.findMany({
    select: {
      code: true,
      difficulty: true,
      isActive: true,
      source: true,
      subcategory: { select: { slug: true, category: { select: { slug: true } } } },
      translations: { select: { locale: true, text: true, explanation: true } },
      options: {
        orderBy: { position: "asc" },
        select: { position: true, isCorrect: true, translations: { select: { locale: true, text: true } } },
      },
    },
  });
  const byCode = new Map(rows.map((row) => [row.code, row]));

  const missing: string[] = [];
  const problems: string[] = [];
  for (const q of content.questions) {
    const row = byCode.get(q.data.code);
    if (!row) {
      missing.push(q.data.code);
      continue;
    }
    const where = q.data.code;
    if (row.subcategory.slug !== q.subcategory || row.subcategory.category.slug !== q.category) {
      problems.push(`${where}: wrong category or subcategory`);
    }
    if (row.difficulty.toLowerCase() !== q.data.difficulty) problems.push(`${where}: difficulty differs`);
    if (row.source !== "ORIGINAL" && q.data.source.type === "original") problems.push(`${where}: source differs`);

    for (const locale of ["fr", "en"] as const) {
      const translation = row.translations.find((t) => t.locale === locale);
      if (!translation) problems.push(`${where}: missing ${locale} translation`);
      else if (translation.text !== q.data.text[locale] || translation.explanation !== q.data.explanation[locale]) {
        problems.push(`${where}: ${locale} text or explanation differs from the file`);
      }
    }

    if (row.options.length !== q.data.options.length) {
      problems.push(`${where}: ${row.options.length} options in the database, ${q.data.options.length} in the file`);
      continue;
    }
    const correct = row.options.filter((option) => option.isCorrect);
    if (correct.length !== 1) problems.push(`${where}: ${correct.length} correct options (must be exactly 1)`);
    else if (correct[0].position !== q.data.correct) problems.push(`${where}: correct option moved`);

    for (const [index, option] of row.options.entries()) {
      for (const locale of ["fr", "en"] as const) {
        const translation = option.translations.find((t) => t.locale === locale);
        if (!translation) problems.push(`${where}: option ${index + 1} has no ${locale} text`);
        else if (translation.text !== q.data.options[index][locale]) {
          problems.push(`${where}: option ${index + 1} ${locale} text differs from the file`);
        }
      }
    }
  }

  check(missing.length === 0, `all ${content.questions.length} questions from the files are in the database`, `${missing.length} questions are missing, run npm run db:seed (first: ${missing.slice(0, 5).join(", ")})`);
  check(problems.length === 0, "options, translations and correct answers match the files", `${problems.length} mismatches`);
  for (const problem of problems.slice(0, 15)) console.log(`        ${problem}`);

  const inFiles = new Set(content.questions.map((q) => q.data.code));
  const extra = rows.filter((row) => !inFiles.has(row.code));
  if (extra.length > 0) note(`${extra.length} questions exist in the database but not in the files (added through another route?)`);
  const inactive = rows.filter((row) => !row.isActive).length;
  if (inactive > 0) note(`${inactive} questions are inactive and never appear in exams`);

  const perCategory = new Map<string, number>();
  for (const row of rows.filter((r) => r.isActive)) {
    const slug = row.subcategory.category.slug;
    perCategory.set(slug, (perCategory.get(slug) ?? 0) + 1);
  }
  console.log(`\n  Active questions in PostgreSQL: ${[...perCategory.values()].reduce((a, b) => a + b, 0)}`);
  for (const [slug, count] of [...perCategory.entries()].sort()) {
    console.log(`    ${slug.padEnd(14)} ${count}`);
  }
}

// ---------------------------------------------------------------- 2. smoke

type View = Awaited<ReturnType<typeof generateExam>>;

async function correctOptions(questionIds: string[]) {
  const rows = await prisma.answerOption.findMany({
    where: { isCorrect: true, questionId: { in: questionIds } },
    select: { id: true, questionId: true },
  });
  return new Map(rows.map((row) => [row.questionId, row.id]));
}

function checkView(slug: string, view: View, expectedCount: number) {
  const ids = view.questions.map((q) => q.id);
  check(ids.length === expectedCount, `${slug}: ${ids.length} questions drawn`, `${slug}: drew ${ids.length} questions, expected ${expectedCount}`);
  check(new Set(ids).size === ids.length, `${slug}: no question appears twice`, `${slug}: a question appears twice`);
  check(view.questions.every((q) => q.options.length >= 2), `${slug}: every question has options`, `${slug}: a question has fewer than 2 options`);
  const json = JSON.stringify(view);
  check(!/isCorrect|explanation/.test(json), `${slug}: the running exam exposes no answers`, `${slug}: the exam payload leaks isCorrect or explanation`);
}

async function smokeExam(userId: string, exam: { slug: string; expected: number }) {
  const view = await generateExam(userId, { examSlug: exam.slug, locale: "fr", mode: "EXAM", randomOrder: true });
  checkView(exam.slug, view, exam.expected);

  const ids = view.questions.map((q) => q.id);
  const correct = await correctOptions(ids);
  let right = 0;
  let wrong = 0;
  let blank = 0;
  for (const [index, question] of view.questions.entries()) {
    if (index === 0) {
      blank++; // left unanswered on purpose
      continue;
    }
    if (index === 1 && view.questions.length > 2) {
      const wrongOption = question.options.find((option) => option.id !== correct.get(question.id));
      await saveAnswer(userId, view.attempt.id, question.id, wrongOption!.id);
      wrong++;
      continue;
    }
    await saveAnswer(userId, view.attempt.id, question.id, correct.get(question.id)!);
    right++;
  }

  const results = await submitExam(userId, view.attempt.id);
  const expectedScore = computeScore(right, ids.length);
  check(
    results.score.correct === right && results.score.incorrect === wrong && results.score.unanswered === blank,
    `${exam.slug}: graded ${right} right, ${wrong} wrong, ${blank} unanswered as expected`,
    `${exam.slug}: graded ${results.score.correct}/${results.score.incorrect}/${results.score.unanswered}, expected ${right}/${wrong}/${blank}`,
  );
  check(results.score.outOf20 === expectedScore, `${exam.slug}: score ${results.score.outOf20}/20`, `${exam.slug}: score ${results.score.outOf20}, expected ${expectedScore}`);
  return { ids, answeredIds: ids.slice(1) };
}

async function verifySmoke() {
  console.log("\n2. Exam engine on the imported questions (throwaway account, deleted afterwards)");

  const exams = await prisma.exam.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: "asc" },
    select: { slug: true, questionCount: true, difficulty: true, categoryId: true, subcategories: { select: { id: true } } },
  });

  const user = await prisma.user.create({
    data: { email: `smoke-${randomUUID()}@qcm.local`, name: "Smoke test", passwordHash: "not-a-real-hash", isDemo: true },
  });

  try {
    let firstLarge: { slug: string; answeredIds: string[]; count: number } | null = null;

    for (const exam of exams) {
      const available = await prisma.question.count({
        where: {
          isActive: true,
          ...(exam.difficulty ? { difficulty: exam.difficulty } : {}),
          subcategory: exam.subcategories.length > 0 ? { id: { in: exam.subcategories.map((s) => s.id) } } : { categoryId: exam.categoryId },
        },
      });
      if (available === 0) {
        note(`${exam.slug}: no questions yet (content gap)`);
        continue;
      }
      if (available < exam.questionCount) note(`${exam.slug}: only ${available} of ${exam.questionCount} questions available, the exam will be shorter`);

      const expected = Math.min(exam.questionCount, available);
      const result = await smokeExam(user.id, { slug: exam.slug, expected });
      if (!firstLarge && available >= expected * 2) {
        firstLarge = { slug: exam.slug, answeredIds: result.answeredIds, count: expected };
      }
    }

    if (firstLarge) {
      const again = await generateExam(user.id, { examSlug: firstLarge.slug, locale: "fr", mode: "EXAM", randomOrder: true });
      const seen = new Set(firstLarge.answeredIds);
      const overlap = again.questions.filter((q) => seen.has(q.id)).length;
      check(overlap === 0, `${firstLarge.slug}: a second attempt shows only unseen questions (overlap 0)`, `${firstLarge.slug}: ${overlap} already answered questions came back although unseen ones exist`);
    } else {
      note("not enough questions in any exam template to test the unseen-first selection yet");
    }

    // practice mode with immediate correction over the whole bank
    const practice = await generateExam(user.id, { questionCount: 5, locale: "en", mode: "PRACTICE", randomOrder: true });
    const correct = await correctOptions(practice.questions.map((q) => q.id));
    const first = practice.questions[0];
    const answer = await saveAnswer(user.id, practice.attempt.id, first.id, correct.get(first.id)!);
    check("correct" in answer && answer.correct === true && answer.explanation.length > 20, "immediate correction reveals a correct answer with its explanation", "immediate correction did not return the expected reveal");
    try {
      await saveAnswer(user.id, practice.attempt.id, first.id, first.options[0].id);
      fail("immediate correction allowed a second answer to the same question");
    } catch (err) {
      check(err instanceof AppError && err.code === "ANSWER_LOCKED", "an answered question is locked in immediate mode", `unexpected error when answering twice: ${String(err)}`);
    }
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
  }
}

// -------------------------------------------------------------------- main

try {
  await verifyIntegrity();
  if (!process.argv.includes("--skip-smoke")) await verifySmoke();
} catch (err) {
  console.error(err);
  fail(`unexpected error: ${String(err)}`);
} finally {
  await prisma.$disconnect();
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} problems`);
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}
console.log("\nAll checks passed.");

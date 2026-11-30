import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { correctIsLongestShare, positionShares } from "../src/lib/content-quality.js";
import { loadContent } from "./lib/load-content.js";

const planSchema = z.object({
  totalTarget: z.number().int().positive(),
  targets: z.record(z.string(), z.number().int().min(0)),
});

const here = path.dirname(fileURLToPath(import.meta.url));
const plan = planSchema.parse(JSON.parse(await readFile(path.join(here, "../content/plan.json"), "utf8")));
const { taxonomy, questions, errors, warnings } = await loadContent();

if (!taxonomy) {
  console.error("taxonomy.json is invalid, cannot build the report");
  process.exit(1);
}

const pad = (value: string | number, width: number) => String(value).padStart(width);
const key = (category: string, subcategory: string) => `${category}/${subcategory}`;
const pct = (part: number, whole: number) => (whole === 0 ? "-" : `${Math.round((part / whole) * 100)}%`);

const bySub = new Map<string, typeof questions>();
for (const q of questions) {
  const k = key(q.category, q.subcategory);
  bySub.set(k, [...(bySub.get(k) ?? []), q]);
}

const targetTotal = Object.values(plan.targets).reduce((sum, n) => sum + n, 0);
console.log(`\nQuestion bank report (content files, before import)`);
console.log(`Total: ${questions.length} / ${plan.totalTarget} planned (${pct(questions.length, plan.totalTarget)})`);
if (targetTotal !== plan.totalTarget) {
  console.log(`  note: subcategory targets add up to ${targetTotal}, plan.json says ${plan.totalTarget}`);
}

console.log("\nBy category");
console.log(`  ${"category".padEnd(14)} ${pad("have", 5)} ${pad("target", 7)} ${pad("gap", 5)}  progress`);
const gaps: { name: string; gap: number }[] = [];
for (const category of taxonomy.categories) {
  let have = 0;
  let target = 0;
  for (const sub of category.subcategories) {
    const k = key(category.slug, sub.slug);
    const count = bySub.get(k)?.length ?? 0;
    const goal = plan.targets[k] ?? 0;
    have += count;
    target += goal;
    if (goal > count) gaps.push({ name: k, gap: goal - count });
  }
  console.log(
    `  ${category.slug.padEnd(14)} ${pad(have, 5)} ${pad(target, 7)} ${pad(Math.max(0, target - have), 5)}  ${pct(have, target)}`,
  );
}

console.log("\nBy subcategory (those with questions or a target)");
for (const category of taxonomy.categories) {
  for (const sub of category.subcategories) {
    const k = key(category.slug, sub.slug);
    const list = bySub.get(k) ?? [];
    const goal = plan.targets[k] ?? 0;
    if (list.length === 0 && goal === 0) continue;
    const level = (d: string) => list.filter((q) => q.data.difficulty === d).length;
    const status = goal === 0 ? "extra" : list.length >= goal ? "done " : "gap  ";
    console.log(
      `  ${status} ${k.padEnd(42)} ${pad(list.length, 3)}/${String(goal).padEnd(3)}  easy ${pad(level("easy"), 2)}  medium ${pad(level("medium"), 2)}  hard ${pad(level("hard"), 2)}`,
    );
  }
}

const all = questions.map((q) => q.data);
const level = (d: string) => all.filter((q) => q.difficulty === d).length;
console.log(
  `\nDifficulty: easy ${level("easy")} (${pct(level("easy"), all.length)}), medium ${level("medium")} (${pct(level("medium"), all.length)}), hard ${level("hard")} (${pct(level("hard"), all.length)})   [aim: about 35/45/20]`,
);
console.log(
  `Correct answer position A/B/C/D: ${positionShares(all).map((s) => `${Math.round(s * 100)}%`).join(" / ")}   [aim: about 25% each]`,
);
console.log(
  `Correct option is the longest one: ${Math.round(correctIsLongestShare(all) * 100)}%   [about 25% is expected by chance]`,
);
const pastExam = questions.filter((q) => q.data.source.type === "past_exam").length;
console.log(`Sources: ${questions.length - pastExam} original practice questions, ${pastExam} verified past-exam questions`);

console.log("\nExam templates: can they be filled from the content files?");
for (const exam of taxonomy.exams) {
  const keys =
    exam.subcategories.length > 0
      ? new Set(exam.subcategories)
      : new Set(
          taxonomy.categories
            .find((c) => c.slug === exam.category)
            ?.subcategories.map((s) => key(exam.category, s.slug)) ?? [],
        );
  const available = questions.filter(
    (q) =>
      keys.has(key(q.category, q.subcategory)) && (!exam.difficulty || q.data.difficulty === exam.difficulty),
  ).length;
  const status = available >= exam.questionCount ? "ok   " : available === 0 ? "EMPTY" : "short";
  console.log(
    `  ${status} ${exam.slug.padEnd(26)} ${pad(available, 3)} available / ${exam.questionCount} wanted`,
  );
}

gaps.sort((a, b) => b.gap - a.gap);
console.log("\nLargest remaining gaps");
for (const { name, gap } of gaps.slice(0, 12)) console.log(`  ${name.padEnd(42)} ${gap} more`);

console.log(`\nValidation: ${errors.length} errors, ${warnings.length} warnings`);
for (const message of errors) console.log(`  ERROR   ${message}`);
for (const message of warnings.slice(0, 15)) console.log(`  warning ${message}`);
if (warnings.length > 15) console.log(`  ... and ${warnings.length - 15} more warnings (npm run content:validate lists them all)`);

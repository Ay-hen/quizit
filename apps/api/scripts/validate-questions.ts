import { loadContent } from "./lib/load-content.js";

const { taxonomy, questions, errors, warnings } = await loadContent();

console.log(`\nQuestions found: ${questions.length}`);

if (taxonomy) {
  console.log("\nBy category / difficulty");
  for (const category of taxonomy.categories) {
    const inCategory = questions.filter((q) => q.category === category.slug);
    const count = (difficulty: string) =>
      inCategory.filter((q) => q.data.difficulty === difficulty).length;
    console.log(
      `  ${category.slug.padEnd(14)} total ${String(inCategory.length).padStart(4)}` +
        `  (easy ${count("easy")}, medium ${count("medium")}, hard ${count("hard")})`,
    );
  }

  const pastExam = questions.filter((q) => q.data.source.type === "past_exam").length;
  console.log(
    `\nSource: ${questions.length - pastExam} original, ${pastExam} verified past exam`,
  );
}

if (warnings.length > 0) {
  console.log(`\nWarnings (${warnings.length})`);
  for (const warning of warnings) console.log(`  - ${warning}`);
}

if (errors.length > 0) {
  console.error(`\nErrors (${errors.length})`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log("\nContent is valid.");

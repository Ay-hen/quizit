import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ZodError } from "zod";
import {
  questionFileSchema,
  taxonomySchema,
  type QuestionImport,
  type Taxonomy,
} from "@qcm/shared";
import {
  checkQuestionQuality,
  correctIsLongestShare,
  findNearDuplicates,
  positionShares,
} from "../../src/lib/content-quality.js";
import { fingerprintOf } from "../../src/lib/fingerprint.js";

const CONTENT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../content",
);

export type LoadedQuestion = {
  file: string;
  category: string;
  subcategory: string;
  data: QuestionImport;
  fingerprintFr: string;
  fingerprintEn: string;
};

export type LoadedContent = {
  taxonomy: Taxonomy | null;
  questions: LoadedQuestion[];
  errors: string[];
  warnings: string[];
};

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (entry.name.endsWith(".json")) {
      files.push(full);
    }
  }
  return files.sort();
}

function formatIssues(file: string, error: ZodError): string[] {
  return error.issues.map(
    (issue) => `${file}: ${issue.path.join(".") || "(root)"} - ${issue.message}`,
  );
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, "utf8"));
}

export async function loadContent(): Promise<LoadedContent> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const questions: LoadedQuestion[] = [];

  // ---- taxonomy
  let taxonomy: Taxonomy | null = null;
  const taxonomyFile = path.join(CONTENT_DIR, "taxonomy.json");
  try {
    const parsed = taxonomySchema.safeParse(await readJson(taxonomyFile));
    if (parsed.success) {
      taxonomy = parsed.data;
    } else {
      errors.push(...formatIssues("taxonomy.json", parsed.error));
    }
  } catch (err) {
    errors.push(`taxonomy.json: cannot read or parse (${(err as Error).message})`);
  }

  const validKeys = new Set<string>();
  if (taxonomy) {
    const categorySlugs = new Set<string>();
    for (const category of taxonomy.categories) {
      if (categorySlugs.has(category.slug)) {
        errors.push(`taxonomy.json: duplicate category slug "${category.slug}"`);
      }
      categorySlugs.add(category.slug);

      const subSlugs = new Set<string>();
      for (const sub of category.subcategories) {
        if (subSlugs.has(sub.slug)) {
          errors.push(
            `taxonomy.json: duplicate subcategory "${sub.slug}" in "${category.slug}"`,
          );
        }
        subSlugs.add(sub.slug);
        validKeys.add(`${category.slug}/${sub.slug}`);
      }
    }

    const examSlugs = new Set<string>();
    for (const exam of taxonomy.exams) {
      if (examSlugs.has(exam.slug)) {
        errors.push(`taxonomy.json: duplicate exam slug "${exam.slug}"`);
      }
      examSlugs.add(exam.slug);
      if (!categorySlugs.has(exam.category)) {
        errors.push(`taxonomy.json: exam "${exam.slug}" uses unknown category "${exam.category}"`);
      }
      for (const key of exam.subcategories) {
        if (!validKeys.has(key)) {
          errors.push(`taxonomy.json: exam "${exam.slug}" references unknown subcategory "${key}"`);
        }
      }
    }

    const achievementCodes = new Set<string>();
    for (const achievement of taxonomy.achievements) {
      if (achievementCodes.has(achievement.code)) {
        errors.push(`taxonomy.json: duplicate achievement code "${achievement.code}"`);
      }
      achievementCodes.add(achievement.code);
    }
  }

  // ---- questions
  let files: string[] = [];
  try {
    files = await walk(path.join(CONTENT_DIR, "questions"));
  } catch (err) {
    errors.push(`questions/: cannot read directory (${(err as Error).message})`);
  }

  for (const absolute of files) {
    const file = path.relative(CONTENT_DIR, absolute);
    let raw: unknown;
    try {
      raw = await readJson(absolute);
    } catch (err) {
      errors.push(`${file}: invalid JSON (${(err as Error).message})`);
      continue;
    }

    const parsed = questionFileSchema.safeParse(raw);
    if (!parsed.success) {
      errors.push(...formatIssues(file, parsed.error));
      continue;
    }

    const key = `${parsed.data.category}/${parsed.data.subcategory}`;
    if (taxonomy && !validKeys.has(key)) {
      errors.push(`${file}: unknown category/subcategory "${key}" (not in taxonomy.json)`);
      continue;
    }

    for (const data of parsed.data.questions) {
      if (data.options.length !== 4) {
        warnings.push(
          `${file}: ${data.code} has ${data.options.length} options (4 is the default)`,
        );
      }
      questions.push({
        file,
        category: parsed.data.category,
        subcategory: parsed.data.subcategory,
        data,
        fingerprintFr: fingerprintOf(data.text.fr),
        fingerprintEn: fingerprintOf(data.text.en),
      });
    }
  }

  // ---- duplicates across the whole bank
  const byCode = new Map<string, LoadedQuestion>();
  const byFr = new Map<string, LoadedQuestion>();
  const byEn = new Map<string, LoadedQuestion>();
  for (const q of questions) {
    const sameCode = byCode.get(q.data.code);
    if (sameCode) {
      errors.push(`${q.file}: duplicate code ${q.data.code} (also in ${sameCode.file})`);
    }
    byCode.set(q.data.code, q);

    const sameFr = byFr.get(q.fingerprintFr);
    if (sameFr) {
      errors.push(
        `${q.file}: ${q.data.code} has the same French text as ${sameFr.data.code} (${sameFr.file})`,
      );
    }
    byFr.set(q.fingerprintFr, q);

    const sameEn = byEn.get(q.fingerprintEn);
    if (sameEn) {
      errors.push(
        `${q.file}: ${q.data.code} has the same English text as ${sameEn.data.code} (${sameEn.file})`,
      );
    }
    byEn.set(q.fingerprintEn, q);
  }

  // ---- quality: translations, explanations, near duplicates
  for (const q of questions) {
    const result = checkQuestionQuality(q.data);
    errors.push(...result.errors.map((message) => `${q.file}: ${q.data.code} ${message}`));
    warnings.push(...result.warnings.map((message) => `${q.file}: ${q.data.code} ${message}`));
  }

  const byId = new Map(questions.map((q) => [q.data.code, q]));
  for (const pair of findNearDuplicates(
    questions.map((q) => ({ id: q.data.code, text: q.data.text.fr })),
  )) {
    const a = byId.get(pair.a)!;
    const b = byId.get(pair.b)!;
    const message = `${a.data.code} (${a.file}) and ${b.data.code} (${b.file}) are ${Math.round(pair.score * 100)}% alike`;
    // Identical wording is an error; very similar wording needs a human look.
    if (pair.score >= 0.999) errors.push(`near-duplicate questions: ${message}`);
    else warnings.push(`similar questions: ${message}`);
  }

  // ---- writing habits that make answers guessable (only meaningful with enough questions)
  const groups = new Map<string, LoadedQuestion[]>([["the whole bank", questions]]);
  for (const q of questions) {
    const group = groups.get(q.file) ?? [];
    group.push(q);
    groups.set(q.file, group);
  }
  for (const [name, group] of groups) {
    if (group.length < 20) continue;
    const data = group.map((q) => q.data);
    positionShares(data).forEach((share, index) => {
      if (share > 0.4) {
        warnings.push(
          `${name}: correct answer is option #${index + 1} in ${Math.round(share * 100)}% of questions: vary the position`,
        );
      }
    });
    const longest = correctIsLongestShare(data);
    if (longest > 0.4) {
      warnings.push(
        `${name}: the correct option is the longest in ${Math.round(longest * 100)}% of questions (about 25% is expected): balance the option lengths`,
      );
    }
  }

  return { taxonomy, questions, errors, warnings };
}

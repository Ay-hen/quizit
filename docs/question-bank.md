# Question bank

Target: at least 1,000 original bilingual (French and English) QCM questions for Moroccan
competitive exams in IT and engineering. The plan per subcategory is in
`apps/api/content/plan.json`; progress is shown by `npm run content:report`.

## Where things are

- `apps/api/content/taxonomy.json`: categories, subcategories, exam templates, achievements.
- `apps/api/content/questions/<category>/<subcategory>.json`: the questions (source of truth).
- `apps/api/content/plan.json`: target number of questions per subcategory.

## Commands (run inside the api container)

    npm run content:validate     # schema, duplicates, translation checks. Run before every import
    npm run content:report       # counts per category and subcategory against the plan, exam readiness, gaps
    npm run db:seed              # imports the content (idempotent: safe to run again)
    npm run content:verify-db    # compares PostgreSQL with the files, then runs real exams on the imported questions
    npm run content:verify-db -- --skip-smoke    # integrity check only

With Docker: `docker compose exec api npm run <command>`.

## Original questions versus real past exams

Every question in the bank is an **original practice question** written for this platform.
None comes from a real Moroccan concours paper, and none claims to.

A question may only be marked as a past-exam question when you can point to a verifiable source:

    "source": { "type": "past_exam", "reference": "Concours ..., session ...", "year": 2022 }

The validator rejects `past_exam` without both `reference` and `year`. The reports count the two
kinds separately. Never invent a source.

## Writing rules (enforced by the validator where possible)

- Four options, exactly one correct, plausible distractors based on real misconceptions.
- French and English for the question, every option and the explanation. Numbers and code must be identical in both languages (checked automatically).
- The explanation says why the answer is right and why the common wrong answers are wrong. Aim for two or three sentences.
- No "all of the above" or "none of the above": options are shuffled.
- Code questions: the code appears in backticks and is identical in both languages.
- The position of the correct option is balanced (about 25% each) and the correct option is not systematically the longest (both are reported).
- Difficulty mix, bank wide: about 35% easy, 45% medium, 20% hard.
- Style: practical, unambiguous questions in the spirit of public-sector IT exams (concepts, reading and tracing short code, SQL, networking calculations, Linux commands) rather than trick questions.

## How accuracy was checked

- **Executed**: every question whose answer is a computed result (program output, SQL result, subnet calculation, shell output, complexity loop counts) was run in the real language runtime (Java 21, Python, SQLite, Bash) and the marked answer was compared with the actual output before the file was written. The shipped JSON was then re-checked the same way.
- **Automated**: schema, duplicate and near-duplicate detection, translation parity (numbers and code), language heuristics, answer-position and answer-length balance.
- **Not machine-checkable**: purely conceptual questions (definitions, best practices, theory). Those were written carefully but they need a review by a subject-matter expert before you rely on them for real preparation.

## Adding a batch

1. Create or extend the JSON file for the subcategory (copy the structure of an existing file).
2. `npm run content:validate` until it says "Content is valid" with no warnings.
3. `npm run content:report` to see the gap shrink, then `npm run db:seed` and `npm run content:verify-db`.

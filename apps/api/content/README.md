# Content pipeline

All learning content lives in this folder as JSON and is loaded into PostgreSQL
by `npm run db:seed`. Always validate first:

    npm run content:validate --workspace=@qcm/api

## Layout

- `taxonomy.json`: categories, subcategories, exam templates, achievements (FR + EN).
- `questions/<category>/<subcategory>.json`: one file per subcategory.

## Question format

    {
      "category": "dev",
      "subcategory": "java",
      "questions": [
        {
          "code": "JAVA-001",
          "difficulty": "easy",
          "tags": ["java", "oop"],
          "text": { "fr": "...", "en": "..." },
          "options": [{ "fr": "...", "en": "..." }, ...],
          "correct": 1,
          "explanation": { "fr": "...", "en": "..." }
        }
      ]
    }

- `code` is the stable ID (letters, then `-`, then 3-4 digits). Never reuse or renumber a code.
- `correct` is the zero-based index of the right option. Four options is the default.
- French and English are both required for text, every option and the explanation.

## Sources: original vs real past exams

By default a question is `original` practice material written for this platform.

A question may only be marked as a real past exam question when you can point to a
verifiable source:

    "source": { "type": "past_exam", "reference": "Concours ..., session ...", "year": 2022 }

The validator rejects `past_exam` without both `reference` and `year`, and rejects
a `year` on an original question. Never invent a source.

## Rules enforced by the validator

- Schema valid, unique codes, no duplicate French or English question text across the bank.
- Category and subcategory must exist in `taxonomy.json`.
- No duplicate option text within a question.
- Warning when a question does not have 4 options, or when one answer position dominates.

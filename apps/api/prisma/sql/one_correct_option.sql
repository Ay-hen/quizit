-- Guarantees at most one correct option per question at the database level.
-- Prisma cannot express partial indexes in schema.prisma, so this is added with a
-- custom migration (see README: "One correct option per question").
CREATE UNIQUE INDEX "AnswerOption_one_correct_per_question"
  ON "AnswerOption" ("questionId")
  WHERE "isCorrect" = true;

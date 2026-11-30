/**
 * Rebuilds the adaptive learning profile (UserTopicMastery) from graded answers.
 *
 *   npm run learning:backfill                 # every user with graded answers
 *   npm run learning:backfill -- --user <id>  # one user
 *
 * Run it once after the migration that adds UserTopicMastery (existing users have
 * history but no profile rows yet), and again after changing the mastery model.
 * Idempotent: a user's rows are replaced, never added to. Run it while the API is idle
 * or at low traffic: answers recorded during the rebuild of the same user could be lost.
 */
import { PrismaClient } from "@prisma/client";
import { rebuildProfile, type RebuildDb } from "../src/modules/learning/profile-rebuild.js";

const prisma = new PrismaClient();

async function main() {
  const flag = process.argv.indexOf("--user");
  const only = flag >= 0 ? process.argv[flag + 1] : undefined;

  const users = only
    ? [{ userId: only }]
    : await prisma.userAnswer.groupBy({ by: ["userId"], where: { isCorrect: { not: null } } });

  let rows = 0;
  for (const { userId } of users) {
    const result = await rebuildProfile(prisma as unknown as RebuildDb, userId);
    rows += result.rows;
    console.log(`${userId}: ${result.rows} profile rows`);
  }
  console.log(`Done: ${users.length} user(s), ${rows} rows.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

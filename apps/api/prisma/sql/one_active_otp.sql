-- At most one live (not consumed, not invalidated) code per user and purpose.
-- The email_otp migration already contains this for existing databases. If you created the
-- baseline AFTER that migration (fresh database), add it once as a custom migration:
--   npx prisma migrate dev --create-only --name one_active_otp
-- then paste this file into the new migration.sql and run `npx prisma migrate dev`.
CREATE UNIQUE INDEX IF NOT EXISTS "OtpCode_one_active_per_user_purpose"
  ON "OtpCode"("userId", "purpose")
  WHERE "consumedAt" IS NULL AND "invalidatedAt" IS NULL;

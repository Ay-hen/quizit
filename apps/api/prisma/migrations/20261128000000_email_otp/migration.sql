-- Email OTP verification and OTP-based password recovery.
--
-- The repository shipped without a baseline migration. This migration is therefore written to be
-- safe in both situations:
--   * Existing database (tables already created): it applies the changes below and backfills
--     User.emailVerifiedAt so nobody who already has an account is locked out.
--   * Brand new database (no "User" table yet): it does nothing. Create the baseline afterwards with
--     `npm run db:migrate -- --name init`; Prisma generates it from schema.prisma, which already
--     contains these changes.

DO $$
BEGIN
  IF to_regclass('"User"') IS NULL THEN
    RAISE NOTICE 'email_otp: no "User" table yet, skipping (the baseline migration will include it)';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OtpPurpose') THEN
    CREATE TYPE "OtpPurpose" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'User' AND column_name = 'emailVerifiedAt'
  ) THEN
    ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);
    -- Everyone who registered before verification existed keeps working, demo accounts included.
    UPDATE "User" SET "emailVerifiedAt" = "createdAt" WHERE "emailVerifiedAt" IS NULL;
  END IF;

  CREATE TABLE IF NOT EXISTS "OtpCode" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "purpose" "OtpPurpose" NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OtpCode_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OtpCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );

  CREATE INDEX IF NOT EXISTS "OtpCode_userId_purpose_createdAt_idx"
    ON "OtpCode"("userId", "purpose", "createdAt" DESC);
  CREATE INDEX IF NOT EXISTS "OtpCode_expiresAt_idx" ON "OtpCode"("expiresAt");

  -- At most one live code per user and purpose, even under concurrent requests.
  CREATE UNIQUE INDEX IF NOT EXISTS "OtpCode_one_active_per_user_purpose"
    ON "OtpCode"("userId", "purpose")
    WHERE "consumedAt" IS NULL AND "invalidatedAt" IS NULL;
END $$;

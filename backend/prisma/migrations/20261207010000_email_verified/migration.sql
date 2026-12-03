-- AlterTable
ALTER TABLE "User" ADD COLUMN "emailVerified" BOOLEAN NOT NULL DEFAULT false;

-- Accounts without a password came from Google sign-in, which proved the email
UPDATE "User" SET "emailVerified" = true WHERE "password" IS NULL AND "demoExpiresAt" IS NULL;

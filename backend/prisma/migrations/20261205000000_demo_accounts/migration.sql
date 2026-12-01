-- Temporary demo accounts: a visitor and its simulated riders, deleted with
-- everything in them once demoExpiresAt has passed.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "demoExpiresAt" TIMESTAMP(3),
ADD COLUMN     "demoVisitorId" TEXT;

-- CreateIndex
CREATE INDEX "User_demoExpiresAt_idx" ON "User"("demoExpiresAt");

-- CreateIndex
CREATE INDEX "User_demoVisitorId_idx" ON "User"("demoVisitorId");


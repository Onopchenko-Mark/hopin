-- Readiness was never used by the app
ALTER TABLE "User" DROP COLUMN "isReady";

-- When a user joined their current group; the longest-standing member
-- inherits the group when the owner's account is deleted
ALTER TABLE "User" ADD COLUMN "joinedGroupAt" TIMESTAMP(3);
UPDATE "User" u SET "joinedGroupAt" = g."createdAt"
FROM "Group" g WHERE u."groupId" = g.id;

-- Deleting a group keeps its payment records instead of failing
ALTER TABLE "FarePayment" DROP CONSTRAINT "FarePayment_groupId_fkey";
ALTER TABLE "FarePayment" ALTER COLUMN "groupId" DROP NOT NULL;
ALTER TABLE "FarePayment" ADD CONSTRAINT "FarePayment_groupId_fkey"
  FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE SET NULL ON UPDATE CASCADE;

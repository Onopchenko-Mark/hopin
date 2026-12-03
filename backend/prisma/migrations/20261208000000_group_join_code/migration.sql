-- Groups are joined with a code of their own instead of their id, so the
-- owner can replace it and the id in page URLs lets nobody in. Existing
-- groups keep their id as their code, so codes already shared still work.
ALTER TABLE "Group" ADD COLUMN "joinCode" TEXT;
UPDATE "Group" SET "joinCode" = id;
ALTER TABLE "Group" ALTER COLUMN "joinCode" SET NOT NULL;

CREATE UNIQUE INDEX "Group_joinCode_key" ON "Group"("joinCode");

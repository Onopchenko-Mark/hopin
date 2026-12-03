-- Each change to a trip in progress bumps its revision, so that clients can
-- drop updates older than the one they have

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

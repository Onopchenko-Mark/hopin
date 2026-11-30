-- Trips and the split of their fuel cost. A trip outlives its group and the
-- accounts of the people on it, whose references are then set to null.

-- CreateEnum
CREATE TYPE "TripStatus" AS ENUM ('in_progress', 'finished');

-- CreateEnum
CREATE TYPE "ShareStatus" AS ENUM ('unpaid', 'marked_paid', 'confirmed');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "fuelEfficiency" DECIMAL(5,2);

-- CreateTable
CREATE TABLE "Trip" (
    "id" TEXT NOT NULL,
    "status" "TripStatus" NOT NULL DEFAULT 'in_progress',
    "groupId" TEXT,
    "driverId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stops" JSONB NOT NULL,
    "legMeters" INTEGER[],
    "totalMeters" INTEGER NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "gasPrice" DECIMAL(6,3),
    "fuelEfficiency" DECIMAL(5,2),
    "extras" JSONB,
    "legs" JSONB,
    "computedTotalCents" INTEGER,
    "totalCents" INTEGER,

    CONSTRAINT "Trip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripParticipant" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "userId" TEXT,
    "isDriver" BOOLEAN NOT NULL DEFAULT false,
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "shareCents" INTEGER,
    "shareStatus" "ShareStatus",

    CONSTRAINT "TripParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Trip_groupId_status_idx" ON "Trip"("groupId", "status");

-- CreateIndex
CREATE INDEX "Trip_driverId_finishedAt_idx" ON "Trip"("driverId", "finishedAt");

-- CreateIndex
CREATE INDEX "TripParticipant_userId_idx" ON "TripParticipant"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "TripParticipant_tripId_userId_key" ON "TripParticipant"("tripId", "userId");

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripParticipant" ADD CONSTRAINT "TripParticipant_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripParticipant" ADD CONSTRAINT "TripParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A group has at most one trip in progress
CREATE UNIQUE INDEX "Trip_groupId_in_progress_key" ON "Trip"("groupId") WHERE "status" = 'in_progress';

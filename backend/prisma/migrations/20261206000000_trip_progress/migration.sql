-- The driver checks off a trip's stops as they go, and may change the rest of
-- the route during the trip

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN     "doneStops" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "startLocation" JSONB;

-- Routes now store an encoded polyline instead of a GeoJSON LineString. The
-- old ones cannot be drawn any more, so drivers regenerate them.
UPDATE "Group" SET "route" = NULL WHERE "route" IS NOT NULL;

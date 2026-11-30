-- Avatars were stored as absolute URLs on whatever host served the upload
-- (http://localhost:8080 in practice). Keep only the path; the frontend adds
-- the API's address.
UPDATE "User"
SET "avatar" = substring("avatar" from '/uploads/avatars/[^/]+$')
WHERE "avatar" ~ '^https?://[^/]+/uploads/avatars/[^/]+$';

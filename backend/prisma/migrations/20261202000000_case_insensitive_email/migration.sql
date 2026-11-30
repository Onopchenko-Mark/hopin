-- Emails are case-insensitive: the app lowercases them on sign-up and sign-in,
-- and this index makes "A@x.com" and "a@x.com" one account in the database.

-- Accounts that differ only in case cannot all keep their email. The oldest of
-- each set keeps it; the others get a placeholder on the reserved .invalid
-- domain, so nothing is deleted but they no longer match a sign-in.
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY lower(email) ORDER BY "createdAt", id) AS n
  FROM "User"
)
UPDATE "User" u SET email = u.id || '@duplicate.invalid'
FROM ranked r
WHERE u.id = r.id AND r.n > 1;

UPDATE "User" SET email = lower(email) WHERE email <> lower(email);

CREATE UNIQUE INDEX "User_email_lower_key" ON "User" (lower(email));

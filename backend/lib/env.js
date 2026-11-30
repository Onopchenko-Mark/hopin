import { logger } from "./logger.js";

// Imported first by server.js so a missing variable stops the boot with a
// clear message instead of failing on the first request.
const required = ["DATABASE_URL", "JWT_SECRET", "CLIENT_URI"];
const missing = required.filter((name) => !process.env[name]);

if (missing.length) {
  logger.fatal(
    `Missing required environment variables: ${missing.join(", ")}. ` +
      "Copy backend/.env.example to backend/.env (see README).",
  );
  process.exit(1);
}

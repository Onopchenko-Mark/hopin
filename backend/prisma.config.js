import "dotenv/config";
import { defineConfig } from "prisma/config";

// The CLI's connection; the app's is in lib/prisma.js. DATABASE_URL is read
// directly rather than through env() so that prisma generate, which needs no
// database, also runs where it is not set (the Docker build).
export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: process.env.DATABASE_URL,
    // Only for prisma migrate diff --from-migrations (the CI drift check)
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});

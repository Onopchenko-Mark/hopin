import { spawnSync } from "node:child_process";
import { createClient } from "redis";
import { testEnv } from "./env.js";

// Runs once per run: checks that Redis is reachable (the app's client would
// retry forever and hang the run) and recreates the test database from the
// migrations.
export default async function setup() {
  const dbName = new URL(testEnv.DATABASE_URL).pathname.slice(1);
  if (!dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to reset database "${dbName}": the name must end in _test`,
    );
  }

  const redis = createClient({
    url: testEnv.REDIS_URL,
    socket: { reconnectStrategy: false },
  }).on("error", () => {});
  await redis.connect().catch((err) => {
    throw new Error(
      `Cannot reach Redis at ${testEnv.REDIS_URL} (${err.code || err.message})`,
    );
  });
  await redis.quit();

  const reset = spawnSync(
    "npx",
    ["prisma", "migrate", "reset", "--force", "--skip-seed", "--skip-generate"],
    { env: { ...process.env, ...testEnv }, encoding: "utf8" },
  );
  if (reset.status !== 0) {
    throw new Error(`prisma migrate reset failed:\n${reset.stderr}`);
  }
}

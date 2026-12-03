import { spawnSync } from "node:child_process";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";
import { createClient } from "redis";
import { testEnv } from "./env.js";

// Runs once per run: refuses databases that may hold real data, checks that
// Redis is reachable (the app's client would retry forever and hang the run)
// and recreates the test database from the migrations.
export default async function setup() {
  const dbName = new URL(testEnv.DATABASE_URL).pathname.slice(1);
  if (!dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to recreate database "${dbName}": the name must end in _test`,
    );
  }
  // Every test flushes the Redis db, and the app uses db 0 by default
  const redisDb = new URL(testEnv.REDIS_URL).pathname.slice(1) || "0";
  if (!/^[1-9]\d*$/.test(redisDb)) {
    throw new Error(
      `Refusing to flush Redis database "${redisDb}": TEST_REDIS_URL must ` +
        "name a database other than 0, such as redis://localhost:6379/1",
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
  await redis.close();

  // Recreate the database and apply the migrations. Prisma's `migrate reset`
  // would do the same, but it refuses to run under AI coding agents.
  const url = new URL(testEnv.DATABASE_URL);
  url.pathname = "/postgres";
  const admin = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url.toString() }),
  });
  try {
    await admin.$executeRawUnsafe(
      `DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`,
    );
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.$disconnect();
  }
  const deploy = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, ...testEnv },
    encoding: "utf8",
  });
  if (deploy.status !== 0) {
    throw new Error(`prisma migrate deploy failed:\n${deploy.stderr}`);
  }

  // Commits in the test database do not wait for the disk. Each test empties
  // every table, and on a slow CI runner those waits added up to a timeout.
  // The data is thrown away anyway, and other databases are not affected.
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testEnv.DATABASE_URL }),
  });
  try {
    await prisma.$executeRawUnsafe(
      `ALTER DATABASE "${dbName}" SET synchronous_commit = off`,
    );
  } finally {
    await prisma.$disconnect();
  }
}
